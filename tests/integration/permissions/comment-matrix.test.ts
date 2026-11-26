import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { comments, commentThreads, reactions, spaces, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as commentModule from "@/modules/comments/comments";
import * as listingModule from "@/modules/comments/listing";
import * as reactionModule from "@/modules/comments/reactions";
import { findPeopleForPage } from "@/modules/pages/page-people";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser } from "../../helpers/accounts";
import { edit, key, makePage, pageRow, publish, restrict } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();

const who = [
  "anonymous",
  "deactivated editor",
  "ended session of editor",
  "organization admin",
  "no access",
  "reader",
  "commenter",
  "editor",
  "editor who can't comment",
  "editor excluded from viewing",
  "editor excluded from editing",
  "space admin",
  "space admin excluded from viewing",
  "space admin excluded from editing",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";
type Page = Awaited<ReturnType<typeof pageRow>>;

const signedOut: Who[] = ["anonymous", "deactivated editor", "ended session of editor"];
const outside: Who[] = ["organization admin", "no access"];
const excluded: Who[] = ["editor excluded from viewing", "space admin excluded from viewing"];
const commenters: Who[] = ["commenter", "editor", "editor excluded from editing", "space admin", "space admin excluded from editing"];
const editors: Who[] = ["editor", "editor who can't comment", "space admin"];
const moderators: Who[] = ["space admin", "space admin excluded from editing"];

const actors = {} as Record<Who, Actor | null>;
const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
let page: Page;
let draftOnly: Page;
let trashed: Page;
let archived: Page;
// On the page: a page comment by the commenter, a reader's thread on the version, and a thread on
// the draft that was never published.
let pageThread: string;
let pageComment: string;
let versionThread: string;
let draftThread: string;
let draftComment: string;
let archivedComment: string;

const view = (person: Who): Result =>
  outside.includes(person) || excluded.includes(person) ? "not_found" : "allowed";
const change = (allowed: Who[], seen = view) => (person: Who): Result =>
  allowed.includes(person) ? "allowed" : seen(person) === "allowed" ? "forbidden" : "not_found";
const canComment = change(commenters);
const canEdit = change(editors);
const never = (): Result => "not_found";
/** Threads on the draft are seen by people who can edit (D3). */
const seesDraft = (person: Who): Result =>
  view(person) === "allowed" && editors.includes(person) ? "allowed" : "not_found";
/** The archived page has no restrictions. */
const viewArchived = (person: Who): Result => (outside.includes(person) ? "not_found" : "allowed");
const spaceAdmins: Who[] = ["space admin", "space admin excluded from viewing", "space admin excluded from editing"];
const nobody = (seen: (person: Who) => Result) => (person: Who): Result =>
  seen(person) === "allowed" ? "forbidden" : seen(person);

const body = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] };
const bad = { type: "doc", content: [{ type: "paragraph" }] };

// "allowed" means authorization passed. Arguments then make the command stop with a conflict or an
// invalid request, so it changes nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  listComments: { run: (a) => listingModule.listComments(db(), a, { pageId: page.id, view: "page" }), result: view },
  "listComments (draft)": { run: (a) => listingModule.listComments(db(), a, { pageId: page.id, view: "draft" }), result: canEdit },
  "listComments (missing)": { run: (a) => listingModule.listComments(db(), a, { pageId: randomUUID(), view: "page" }), result: never },
  "listComments (trashed)": { run: (a) => listingModule.listComments(db(), a, { pageId: trashed.id, view: "page" }), result: never },
  "listComments (never published)": {
    run: (a) => listingModule.listComments(db(), a, { pageId: draftOnly.id, view: "page" }),
    result: (p) => (outside.includes(p) || p === "reader" || p === "commenter" ? "not_found" : "allowed"),
  },
  addPageComment: { run: (a) => commentModule.addPageComment(db(), a, { pageId: page.id, body: bad, key: key() }), result: canComment },
  "addPageComment (trashed)": { run: (a) => commentModule.addPageComment(db(), a, { pageId: trashed.id, body: bad, key: key() }), result: never },
  "addPageComment (archived)": {
    run: (a) => commentModule.addPageComment(db(), a, { pageId: archived.id, body: bad, key: key() }),
    result: nobody(viewArchived),
  },
  // Only people who can edit see it. It has no restrictions.
  "addPageComment (never published)": {
    run: (a) => commentModule.addPageComment(db(), a, { pageId: draftOnly.id, body: bad, key: key() }),
    result: (p) =>
      outside.includes(p) || p === "reader" || p === "commenter"
        ? "not_found"
        : p === "editor who can't comment" ? "forbidden" : "allowed",
  },
  startInlineThread: {
    run: (a) =>
      commentModule.startInlineThread(db(), a, {
        pageId: page.id,
        body,
        key: key(),
        on: { type: "version", anchor: { number: 99, block: 0, from: 0, to: 1 } },
      }),
    result: canComment,
  },
  "startInlineThread (draft)": {
    run: (a) => commentModule.startInlineThread(db(), a, { pageId: page.id, body, key: key(), on: { type: "draft", quote: "" } }),
    result: change(["editor", "space admin"]),
  },
  replyToThread: { run: (a) => commentModule.replyToThread(db(), a, { threadId: pageThread, body: bad, key: key() }), result: canComment },
  "replyToThread (on the draft)": {
    run: (a) => commentModule.replyToThread(db(), a, { threadId: draftThread, body: bad, key: key() }),
    result: change(["editor", "space admin"], seesDraft),
  },
  "replyToThread (missing)": { run: (a) => commentModule.replyToThread(db(), a, { threadId: randomUUID(), body: bad, key: key() }), result: never },
  editComment: {
    run: (a) => commentModule.editComment(db(), a, { commentId: pageComment, body, expectedVersion: 99 }),
    result: change(["commenter"]),
  },
  "editComment (on the draft)": {
    run: (a) => commentModule.editComment(db(), a, { commentId: draftComment, body, expectedVersion: 99 }),
    result: change(["editor"], seesDraft),
  },
  "editComment (missing)": { run: (a) => commentModule.editComment(db(), a, { commentId: randomUUID(), body, expectedVersion: 1 }), result: never },
  deleteComment: {
    run: (a) => commentModule.deleteComment(db(), a, { commentId: pageComment, expectedVersion: 99 }),
    result: change(["commenter", ...moderators]),
  },
  "deleteComment (on the draft)": {
    run: (a) => commentModule.deleteComment(db(), a, { commentId: draftComment, expectedVersion: 99 }),
    result: change(["editor", "space admin"], seesDraft),
  },
  "deleteComment (archived, D18)": {
    run: (a) => commentModule.deleteComment(db(), a, { commentId: archivedComment, expectedVersion: 99 }),
    result: change(spaceAdmins, viewArchived),
  },
  // A page comment can't be resolved, which stops it after authorization.
  resolveThread: { run: (a) => commentModule.resolveThread(db(), a, { threadId: pageThread }), result: canComment },
  "resolveThread (on the draft)": {
    run: (a) => commentModule.resolveThread(db(), a, { threadId: draftThread }),
    result: change(["editor", "space admin"], seesDraft),
  },
  reopenThread: { run: (a) => commentModule.reopenThread(db(), a, { threadId: pageThread }), result: canComment },
  setReaction: {
    run: (a) => reactionModule.setReaction(db(), a, { pageId: page.id, commentId: null, emoji: "x", on: true }),
    result: canComment,
  },
  "setReaction (on a comment)": {
    run: (a) => reactionModule.setReaction(db(), a, { pageId: page.id, commentId: pageComment, emoji: "x", on: true }),
    result: canComment,
  },
  "setReaction (on the draft)": {
    run: (a) => reactionModule.setReaction(db(), a, { pageId: page.id, commentId: draftComment, emoji: "x", on: true }),
    result: change(["editor", "space admin"], seesDraft),
  },
  "setReaction (archived)": {
    run: (a) => reactionModule.setReaction(db(), a, { pageId: archived.id, commentId: null, emoji: "x", on: true }),
    result: nobody(viewArchived),
  },
  "findPeopleForPage (commenting)": {
    run: (a) => findPeopleForPage(db(), a, { pageId: page.id, query: "x", for: "commenting" }),
    result: canComment,
  },
};

// Not protected: a check of text, and a class.
const notProtected = ["isKnownEmoji", "CommentLimitError", "ReactionLimitError"];

beforeAll(async () => {
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin" });
  const sbu = await createSbuRow([], who.filter((name) => name.startsWith("space admin")).map((name) => people[name]));
  const spaceId = (await createSpaceRow(sbu.id)).id;
  const archivedSpaceId = (await createSpaceRow(sbu.id)).id;
  for (const space of [spaceId, archivedSpaceId]) {
    const give = (name: Who, ...permissions: Parameters<typeof grant>[2][]) =>
      grant(space, { type: "user", id: people[name].id }, ...permissions);
    await give("reader", "space.view");
    await give("commenter", "space.comment");
    for (const name of ["editor", "editor excluded from viewing", "editor excluded from editing", "deactivated editor", "ended session of editor"] as const) {
      await give(name, "space.edit", "space.comment");
    }
    await give("editor who can't comment", "space.edit");
  }
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const author = actors.editor!;
  page = await makePage(author, spaceId);
  await edit(author, page.id, "Some text to comment on");
  await publish(author, page.id);
  page = await pageRow(page.id);
  ({ threadId: pageThread, commentId: pageComment } = await commentModule.addPageComment(db(), actors.commenter, { pageId: page.id, body, key: key() }));
  ({ threadId: versionThread } = await commentModule.startInlineThread(db(), actors.commenter, {
    pageId: page.id,
    body,
    key: key(),
    on: { type: "version", anchor: { number: page.currentVersion!, block: 0, from: 0, to: 4 } },
  }));
  await commentModule.resolveThread(db(), actors.commenter, { threadId: versionThread });
  ({ threadId: draftThread, commentId: draftComment } = await commentModule.startInlineThread(db(), author, {
    pageId: page.id,
    body,
    key: key(),
    on: { type: "draft", quote: "unpublished words" },
  }));
  await reactionModule.setReaction(db(), actors.commenter, { pageId: page.id, commentId: null, emoji: "👍", on: true });
  await reactionModule.setReaction(db(), author, { pageId: page.id, commentId: draftComment, emoji: "🎉", on: true });

  draftOnly = await makePage(author, spaceId, { published: false });
  trashed = await makePage(author, spaceId);
  await trashPage(db(), actors["space admin"], { pageId: trashed.id, expectedVersion: trashed.version });
  archived = await makePage(author, archivedSpaceId);
  ({ commentId: archivedComment } = await commentModule.addPageComment(db(), actors.commenter, { pageId: archived.id, body, key: key() }));
  await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, archivedSpaceId));

  const everyoneBut = (...names: Who[]) =>
    who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(page, "view", everyoneBut(...excluded));
  await restrict(page, "edit", everyoneBut("editor excluded from editing", "space admin excluded from editing"));
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [commentModule, listingModule, reactionModule].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]).filter((name) => name !== "findPeopleForPage"));
  expect([...covered, ...notProtected].sort()).toEqual(exported.sort());
});

describe.each(who)("%s", (person) => {
  it.each(Object.keys(operations))("%s", async (name) => {
    const { run, result } = operations[name];
    let outcome: Result = "allowed";
    try {
      await run(actors[person]);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code !== "conflict" && error.code !== "validation_failed") outcome = error.code as Result;
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

it("changed nothing while checking", async () => {
  expect(await db().select().from(commentThreads).where(eq(commentThreads.pageId, page.id))).toHaveLength(3);
  expect(await db().select().from(comments).where(eq(comments.pageId, page.id))).toHaveLength(3);
  expect(await db().select().from(reactions).where(eq(reactions.pageId, page.id))).toHaveLength(2);
});

it.each(who.filter((name) => view(name) === "allowed" && !signedOut.includes(name)))(
  "%s sees the comments they may, and never the draft's text unless they can edit",
  async (person) => {
    const listing = await listingModule.listComments(db(), actors[person], { pageId: page.id, view: "page" });
    const sees = seesDraft(person) === "allowed";
    const expected = sees ? [pageThread, versionThread, draftThread] : [pageThread, versionThread];
    expect(listing.threads.map(({ id }) => id)).toEqual(expected);
    expect(JSON.stringify(listing).includes("unpublished words")).toBe(sees);
    expect(listing.mayComment).toBe(commenters.includes(person));
    expect(listing.pageReactions).toEqual([expect.objectContaining({ emoji: "👍", count: 1 })]);
    // A reaction on a hidden thread's comment isn't counted anywhere.
    expect(JSON.stringify(listing).includes("🎉")).toBe(sees);
    const inline = listing.threads.find(({ id }) => id === versionThread)!;
    expect(inline).toMatchObject({ quote: "Some", resolved: true, place: "attached" });
    if (sees) expect(listing.threads[2]).toMatchObject({ place: "draft", quote: "unpublished words" });
  },
);

it("hidden and missing threads, comments and pages give exactly the same error", async () => {
  const errors = new Set<string>();
  const record = (work: Promise<unknown>) =>
    work.then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  const { reader, commenter } = actors;
  const hidden = actors["editor excluded from viewing"];
  await record(commentModule.replyToThread(db(), commenter, { threadId: draftThread, body, key: key() }));
  await record(commentModule.replyToThread(db(), commenter, { threadId: randomUUID(), body, key: key() }));
  await record(commentModule.replyToThread(db(), hidden, { threadId: pageThread, body, key: key() }));
  await record(commentModule.editComment(db(), reader, { commentId: draftComment, body, expectedVersion: 1 }));
  await record(commentModule.editComment(db(), reader, { commentId: randomUUID(), body, expectedVersion: 1 }));
  await record(commentModule.deleteComment(db(), hidden, { commentId: pageComment, expectedVersion: 1 }));
  await record(reactionModule.setReaction(db(), commenter, { pageId: page.id, commentId: draftComment, emoji: "👍", on: true }));
  await record(listingModule.listComments(db(), hidden, { pageId: page.id, view: "page" }));
  await record(listingModule.listComments(db(), reader, { pageId: trashed.id, view: "page" }));
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
});
