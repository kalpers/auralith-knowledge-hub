import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import {
  auditEvents,
  comments,
  commentThreads,
  idempotencyKeys,
  notifications,
  outboxEvents,
  reactions,
  spaces,
} from "@/db/schema";
import { dispatchOutbox } from "@/infrastructure/outbox/dispatch-outbox";
import {
  addPageComment,
  deleteComment,
  editComment,
  MAX_IN_THREAD,
  MAX_THREADS,
  reopenThread,
  replyToThread,
  resolveThread,
  startInlineThread,
} from "@/modules/comments/comments";
import { listComments } from "@/modules/comments/listing";
import { MAX_EMOJI_PER_ITEM, setReaction } from "@/modules/comments/reactions";
import { createAnnouncementHandlers } from "@/modules/notifications/announce";
import { createNotificationEmailHandlers } from "@/modules/notifications/notification-emails";
import { notificationEventDefinitions } from "@/modules/notifications/notification-events";
import { DEFAULT_EMAIL } from "@/modules/notifications/notification-kinds";
import { countUnread, listNotifications } from "@/modules/notifications/notifications";
import { setMyPreferences } from "@/modules/notifications/preferences";
import { setPageWatch } from "@/modules/notifications/watching";
import { anonymizeUser, deactivateUser } from "@/modules/organization/users";
import type { PageContent } from "@/modules/pages/content";
import { copyPage } from "@/modules/pages/pages";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import { removeVersions } from "@/modules/versions/removal";
import { restoreVersion } from "@/modules/versions/restore";

import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { draftRow, edit, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
type User = Awaited<ReturnType<typeof createUser>>;

let spaceId: string;
let adminUser: User;
let authorUser: User;
let commenterUser: User;
let readerUser: User;
let otherUser: User;
let admin: Actor;
let author: Actor;
let commenter: Actor;
let reader: Actor;
let other: Actor;

beforeEach(async () => {
  await db().delete(outboxEvents);
  [adminUser, authorUser, commenterUser, readerUser, otherUser] = await Promise.all(
    ["Ada Admin", "Art Author", "Cy Commenter", "Rae Reader", "Oto Other"].map((name) => createUser({ name })),
  );
  [admin, author, commenter, reader, other] = await Promise.all(
    [adminUser, authorUser, commenterUser, readerUser, otherUser].map(actorFor),
  );
  spaceId = (await createSpaceRow((await createSbuRow([], [adminUser])).id)).id;
  await grant(spaceId, { type: "user", id: authorUser.id }, "space.edit", "space.comment", "space.delete");
  await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit", "space.comment");
  await grant(spaceId, { type: "user", id: commenterUser.id }, "space.comment");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
});

const words = (value: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: value }] }] });
const mentioning = (value: string, ...userIds: string[]) => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: value }, ...userIds.map((userId) => ({ type: "mention", attrs: { userId } }))],
    },
  ],
});
const marked = (parts: [string, ...string[]][]): PageContent => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: parts.map(([text, ...threadIds]) => ({
        type: "text",
        text,
        ...(threadIds.length && { marks: threadIds.map((threadId) => ({ type: "comment", attrs: { threadId } })) }),
      })),
    },
  ],
});

async function announce(emailEnabled = false) {
  await dispatchOutbox(db(), notificationEventDefinitions, createAnnouncementHandlers(db(), emailEnabled), {
    events: ["notifications.comment-added", "notifications.version-published"],
  });
}
const list = async (actor: Actor) => (await listNotifications(db(), actor)).notifications;
const kinds = async (actor: Actor) => (await list(actor)).map(({ kind }) => kind);
const shown = (actor: Actor, pageId: string, view: "page" | "draft" = "page") => listComments(db(), actor, { pageId, view });
const comment = (actor: Actor, pageId: string, body: unknown = words("Hello")) =>
  addPageComment(db(), actor, { pageId, body, key: key() });
const reply = (actor: Actor, threadId: string, body: unknown = words("Reply")) =>
  replyToThread(db(), actor, { threadId, body, key: key() });
const onVersion = (actor: Actor, page: { id: string }, number: number, block: number, from: number, to: number) =>
  startInlineThread(db(), actor, { pageId: page.id, body: words("About this"), key: key(), on: { type: "version", anchor: { number, block, from, to } } });
const onDraft = (actor: Actor, page: { id: string }, quote: string) =>
  startInlineThread(db(), actor, { pageId: page.id, body: words("Draft note"), key: key(), on: { type: "draft", quote } });
const threadRow = async (id: string) => (await db().select().from(commentThreads).where(eq(commentThreads.id, id)))[0];
const commentRow = async (id: string) => (await db().select().from(comments).where(eq(comments.id, id)))[0];

async function publishedPage(text = "The quick brown fox") {
  const page = await makePage(author, spaceId);
  await edit(author, page.id, text);
  await publish(author, page.id);
  return pageRow(page.id);
}

describe("page comments", () => {
  it("are added, replied to and shown to everyone who can view the page, oldest first", async () => {
    const page = await publishedPage();
    const { threadId } = await comment(commenter, page.id, words("First"));
    await reply(author, threadId, words("Second"));
    await reply(commenter, threadId, words("Third"));
    for (const actor of [reader, commenter, author, admin]) {
      const listing = await shown(actor, page.id);
      expect(listing.threads).toHaveLength(1);
      expect(listing.threads[0]).toMatchObject({ kind: "page", place: "page", quote: null });
      expect(listing.threads[0].comments.map(({ author: name, body }) => [name, JSON.stringify(body)])).toEqual([
        ["Cy Commenter", JSON.stringify(words("First"))],
        ["Art Author", JSON.stringify(words("Second"))],
        ["Cy Commenter", JSON.stringify(words("Third"))],
      ]);
    }
    expect((await shown(reader, page.id)).mayComment).toBe(false);
    expect((await shown(commenter, page.id)).mayComment).toBe(true);
  });

  it("are refused unless valid, and a repeated key adds one only", async () => {
    const page = await publishedPage();
    await expect(comment(commenter, page.id, words(" "))).rejects.toMatchObject({ code: "validation_failed" });
    await expect(comment(commenter, page.id, { type: "doc", content: [{ type: "html", text: "<script>" }] })).rejects.toMatchObject({ code: "validation_failed" });
    const repeated = key();
    const first = await addPageComment(db(), commenter, { pageId: page.id, body: words("Once"), key: repeated });
    const second = await addPageComment(db(), commenter, { pageId: page.id, body: words("Once"), key: repeated });
    expect(second).toEqual(first);
    await expect(addPageComment(db(), commenter, { pageId: page.id, body: words("Other"), key: repeated })).rejects.toMatchObject({ code: "conflict" });
    expect((await shown(reader, page.id)).threads).toHaveLength(1);
    const [stored] = await db().select().from(idempotencyKeys).where(eq(idempotencyKeys.key, repeated));
    expect(JSON.stringify(stored)).not.toContain("Once");
  });

  it("stop at the limits (D20)", async () => {
    const page = await publishedPage();
    const { threadId } = await comment(commenter, page.id);
    await db().insert(comments).values(
      Array.from({ length: MAX_IN_THREAD - 1 }, () => ({
        organizationId: page.organizationId, threadId, pageId: page.id, authorUserId: commenterUser.id, body: words("x"), schemaVersion: 1,
      })),
    );
    await expect(reply(commenter, threadId)).rejects.toMatchObject({ code: "validation_failed" });
    await db().insert(commentThreads).values(
      Array.from({ length: MAX_THREADS - 1 }, () => ({ organizationId: page.organizationId, pageId: page.id, kind: "page" as const, createdByUserId: commenterUser.id })),
    );
    await expect(comment(commenter, page.id)).rejects.toMatchObject({ code: "validation_failed" });
    // Nothing half done.
    expect(await db().select().from(commentThreads).where(eq(commentThreads.pageId, page.id))).toHaveLength(MAX_THREADS);
  });

  it("make their writer watch the page, unless they turned that off (D14)", async () => {
    const page = await publishedPage();
    await comment(commenter, page.id);
    await setMyPreferences(db(), other, { autoWatch: false, email: { ...DEFAULT_EMAIL } });
    await comment(other, page.id);
    await announce();
    await publish(author, page.id).catch(() => undefined);
    await edit(author, page.id, "changed");
    await publish(author, page.id);
    await announce();
    expect(await kinds(commenter)).toContain("published");
    expect(await kinds(other)).not.toContain("published");
  });
});

describe("editing and deleting (D8, C3)", () => {
  it("lets authors edit their own, marked edited, with a conflict for stale copies", async () => {
    const page = await publishedPage();
    const { commentId } = await comment(commenter, page.id, words("Before"));
    await expect(editComment(db(), author, { commentId, body: words("Theirs"), expectedVersion: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await editComment(db(), commenter, { commentId, body: words("After"), expectedVersion: 1 });
    await expect(editComment(db(), commenter, { commentId, body: words("Again"), expectedVersion: 1 })).rejects.toMatchObject({ code: "conflict" });
    const [shownComment] = (await shown(reader, page.id)).threads[0].comments;
    expect(shownComment.body).toEqual(words("After"));
    expect(shownComment.editedAt).not.toBeNull();
    expect(JSON.stringify(await commentRow(commentId))).not.toContain("Before");
  });

  it("keeps replies when the first is deleted, and hides a thread with nothing left", async () => {
    const page = await publishedPage();
    const { threadId, commentId } = await comment(commenter, page.id);
    const { commentId: replyId } = await reply(author, threadId);
    await setReaction(db(), author, { pageId: page.id, commentId, emoji: "👍", on: true });
    await deleteComment(db(), commenter, { commentId, expectedVersion: 1 });
    let [thread] = (await shown(reader, page.id)).threads;
    expect(thread.comments.map(({ id, body }) => [id, body === null])).toEqual([[commentId, true], [replyId, false]]);
    expect(await db().select().from(reactions).where(eq(reactions.commentId, commentId))).toEqual([]);
    expect((await commentRow(commentId)).body).toBeNull();
    await expect(editComment(db(), commenter, { commentId, body: words("Back"), expectedVersion: 2 })).rejects.toMatchObject({ code: "not_found" });
    await deleteComment(db(), author, { commentId: replyId, expectedVersion: 1 });
    [thread] = (await shown(reader, page.id)).threads;
    expect(thread).toBeUndefined();
    // Deleting your own isn't audited.
    expect(await auditOf(page.id)).not.toContain("pages.comment-deleted");
  });

  it("lets space admins delete anyone's, audited without the text, but not on a page they can't view", async () => {
    const page = await publishedPage();
    const { commentId } = await comment(commenter, page.id, words("Sensitive words"));
    await expect(deleteComment(db(), other, { commentId, expectedVersion: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await deleteComment(db(), admin, { commentId, expectedVersion: 1 });
    const [event] = await db().select().from(auditEvents).where(and(eq(auditEvents.targetId, page.id), eq(auditEvents.event, "pages.comment-deleted")));
    expect(event.details).toEqual({ commentId, authorUserId: commenterUser.id });
    expect(JSON.stringify(event)).not.toContain("Sensitive");

    const hidden = await publishedPage();
    const { commentId: hiddenComment } = await comment(commenter, hidden.id);
    await restrict(hidden, "view", [{ userId: authorUser.id }, { userId: commenterUser.id }]);
    await expect(deleteComment(db(), admin, { commentId: hiddenComment, expectedVersion: 1 })).rejects.toMatchObject({ code: "not_found" });
  });

  it("in an archived space, leaves comments readable, and only admins may delete (D18)", async () => {
    const page = await publishedPage();
    const { threadId, commentId } = await comment(commenter, page.id);
    const { commentId: second } = await reply(commenter, threadId);
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
    expect((await shown(reader, page.id)).threads[0].comments).toHaveLength(2);
    await expect(comment(commenter, page.id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(reply(commenter, threadId)).rejects.toMatchObject({ code: "forbidden" });
    await expect(deleteComment(db(), commenter, { commentId, expectedVersion: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(setReaction(db(), commenter, { pageId: page.id, commentId: null, emoji: "👍", on: true })).rejects.toMatchObject({ code: "forbidden" });
    await deleteComment(db(), admin, { commentId: second, expectedVersion: 1 });
    expect((await shown(reader, page.id)).threads[0].comments).toHaveLength(1);
  });
});

describe("inline threads on a version (C1, C2)", () => {
  it("take their quote from the version, on the server, and refuse a bad or old selection", async () => {
    const page = await publishedPage("The quick brown fox");
    const { threadId } = await onVersion(commenter, page, 2, 0, 4, 9);
    expect(await threadRow(threadId)).toMatchObject({ startedOn: "version", publishedQuote: "quick", anchorVersion: 2 });
    for (const [block, from, to] of [[1, 0, 1], [0, 5, 5], [0, 0, 99]]) {
      await expect(onVersion(commenter, page, 2, block, from, to)).rejects.toMatchObject({ code: "validation_failed" });
    }
    await expect(onVersion(commenter, page, 1, 0, 0, 3)).rejects.toMatchObject({ code: "conflict" });
    await expect(onVersion(reader, page, 2, 0, 0, 3)).rejects.toMatchObject({ code: "forbidden" });
    const listing = await shown(reader, page.id);
    expect(listing.threads[0]).toMatchObject({ kind: "inline", place: "attached", quote: "quick" });
    expect(listing.anchors).toEqual([{ threadId, block: 0, from: 4, to: 9 }]);
  });

  it("wait for the editor to mark them, then follow the text through edits and publishes", async () => {
    const page = await publishedPage("The quick brown fox");
    const { threadId } = await onVersion(commenter, page, 2, 0, 4, 9);
    let draft = await shown(author, page.id, "draft");
    expect(draft.pending).toEqual([{ threadId, block: 0, from: 4, to: 9, text: "The quick brown fox" }]);
    await expect(shown(commenter, page.id, "draft")).rejects.toMatchObject({ code: "forbidden" });
    // As the editor's browser marks it, and someone edits around it.
    await write(author, page.id, marked([["A "], ["very quick", threadId], [" brown fox"]]));
    draft = await shown(author, page.id, "draft");
    expect(draft.pending).toEqual([]);
    expect(draft.threads[0]).toMatchObject({ place: "attached", quote: "very quick" });
    // Readers still see the published text until the next publish.
    expect((await shown(reader, page.id)).threads[0].quote).toBe("quick");
    await publish(author, page.id);
    expect(await threadRow(threadId)).toMatchObject({ markedVersion: 3, publishedQuote: "very quick" });
    expect((await shown(reader, page.id)).threads[0]).toMatchObject({ place: "attached", quote: "very quick" });
    expect((await shown(reader, page.id)).anchors).toEqual([]);
    // The text is deleted.
    await edit(author, page.id, "Something else");
    expect((await shown(author, page.id, "draft")).threads[0].place).toBe("detached");
    await publish(author, page.id);
    expect((await shown(reader, page.id)).threads[0]).toMatchObject({ place: "detached", quote: "very quick" });
    // Restoring the old content brings it back (D17).
    await restoreVersion(db(), author, { pageId: page.id, number: 3, note: null, confirmedUserIds: [], key: key() });
    expect((await shown(reader, page.id)).threads[0].place).toBe("attached");
  });

  it("become detached when a version is published without marking them", async () => {
    const page = await publishedPage("The quick brown fox");
    await onVersion(commenter, page, 2, 0, 4, 9);
    await edit(author, page.id, "The quick brown fox jumps");
    await publish(author, page.id);
    expect((await shown(reader, page.id)).threads[0].place).toBe("detached");
  });

  it("ignore marks that name another page's threads, or none", async () => {
    const page = await publishedPage();
    const elsewhere = await publishedPage();
    const { threadId } = await onVersion(commenter, elsewhere, 2, 0, 0, 3);
    await write(author, page.id, marked([["x", threadId, randomUUID()]]));
    await publish(author, page.id);
    expect(await threadRow(threadId)).toMatchObject({ markedVersion: null, publishedQuote: "The" });
    expect((await shown(reader, page.id)).threads).toEqual([]);
  });
});

describe("inline threads on the draft (6.7)", () => {
  it("are seen only by people who can edit, until a version holds their mark", async () => {
    const page = await publishedPage("Plain text");
    const { threadId } = await onDraft(author, page, "secret draft words");
    await expect(onDraft(commenter, page, "x")).rejects.toMatchObject({ code: "forbidden" });
    expect((await shown(reader, page.id)).threads).toEqual([]);
    expect((await shown(author, page.id)).threads[0]).toMatchObject({ place: "draft", quote: "secret draft words" });
    await expect(reply(commenter, threadId)).rejects.toMatchObject({ code: "not_found" });
    await write(author, page.id, marked([["Plain "], ["new words", threadId]]));
    expect((await shown(author, page.id, "draft")).threads[0]).toMatchObject({ place: "attached", quote: "new words" });
    await publish(author, page.id);
    // Readers see only published text, never what was typed in the draft (C2).
    const seen = await shown(reader, page.id);
    expect(seen.threads[0]).toMatchObject({ place: "attached", quote: "new words" });
    expect(JSON.stringify(seen)).not.toContain("secret");
    await reply(commenter, threadId);
  });

  it("go back to editors only if the only version marking them is removed (C5)", async () => {
    const page = await publishedPage("Plain text");
    const { threadId } = await onDraft(author, page, "draft words");
    const versionThread = (await onVersion(commenter, page, 2, 0, 0, 5)).threadId;
    await write(author, page.id, marked([["Plain", versionThread], [" "], ["text", threadId]]));
    await publish(author, page.id);
    await edit(author, page.id, "Later");
    await publish(author, page.id);
    expect((await shown(reader, page.id)).threads).toHaveLength(2);
    await removeVersions(db(), admin, { pageId: page.id, numbers: [3], reason: "other", note: null, deleteDiscarded: false, fileVersionIds: [] });
    expect(await threadRow(threadId)).toMatchObject({ markedVersion: null, publishedQuote: null });
    // Started on version 2, which remains.
    expect(await threadRow(versionThread)).toMatchObject({ markedVersion: null, publishedQuote: "Plain" });
    expect((await shown(reader, page.id)).threads.map(({ id }) => id)).toEqual([versionThread]);
  });
});

describe("resolving (6.3)", () => {
  it("is for inline threads, by anyone who can comment, and a reply reopens", async () => {
    const page = await publishedPage();
    const { threadId } = await onVersion(commenter, page, 2, 0, 0, 3);
    const pageThread = (await comment(commenter, page.id)).threadId;
    await expect(resolveThread(db(), commenter, { threadId: pageThread })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(resolveThread(db(), reader, { threadId })).rejects.toMatchObject({ code: "forbidden" });
    await resolveThread(db(), other, { threadId });
    await resolveThread(db(), commenter, { threadId });
    let [thread] = (await shown(reader, page.id)).threads;
    expect(thread).toMatchObject({ resolved: true, resolvedBy: "Oto Other" });
    expect((await shown(reader, page.id)).anchors).toEqual([]);
    await reopenThread(db(), commenter, { threadId });
    expect((await shown(reader, page.id)).threads[0].resolved).toBe(false);
    await resolveThread(db(), commenter, { threadId });
    await reply(author, threadId);
    [thread] = (await shown(reader, page.id)).threads;
    expect(thread.resolved).toBe(false);
  });
});

describe("reactions (D9)", () => {
  it("are added once, removed, named, and limited to known emoji", async () => {
    const page = await publishedPage();
    const { commentId } = await comment(commenter, page.id);
    const react = (actor: Actor, emoji: string, on = true, target: string | null = null) =>
      setReaction(db(), actor, { pageId: page.id, commentId: target, emoji, on });
    await react(commenter, "👍");
    await react(commenter, "👍");
    await react(author, "👍");
    await react(author, "🎉", true, commentId);
    await expect(react(reader, "👍")).rejects.toMatchObject({ code: "forbidden" });
    await expect(react(commenter, "<b>")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(react(commenter, "🇦")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(setReaction(db(), commenter, { pageId: randomUUID(), commentId, emoji: "👍", on: true })).rejects.toMatchObject({ code: "not_found" });
    const listing = await shown(reader, page.id);
    expect(listing.pageReactions).toEqual([{ emoji: "👍", count: 2, mine: false, names: ["Cy Commenter", "Art Author"] }]);
    expect(listing.threads[0].comments[0].reactions).toEqual([{ emoji: "🎉", count: 1, mine: false, names: ["Art Author"] }]);
    expect((await shown(author, page.id)).pageReactions[0].mine).toBe(true);
    await react(author, "👍", false);
    await react(author, "👍", false);
    expect((await shown(reader, page.id)).pageReactions).toMatchObject([{ count: 1 }]);
  });

  it("hold up to 20 different emoji on an item", async () => {
    const page = await publishedPage();
    const many = ["😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "😚", "😙", "😋"];
    for (const emoji of many.slice(0, MAX_EMOJI_PER_ITEM)) {
      await setReaction(db(), commenter, { pageId: page.id, commentId: null, emoji, on: true });
    }
    await expect(setReaction(db(), author, { pageId: page.id, commentId: null, emoji: many[20], on: true })).rejects.toMatchObject({ code: "validation_failed" });
    // One already there can still be added by someone else.
    await setReaction(db(), author, { pageId: page.id, commentId: null, emoji: many[0], on: true });
  });
});

describe("notifications (C4, D11, D12)", () => {
  it("tell watchers of comments, earlier writers of replies, and the mentioned, once each, never the writer", async () => {
    const page = await publishedPage();
    await announce();
    // The author watches from publishing.
    const { threadId } = await comment(commenter, page.id, words("Question"));
    await announce();
    expect(await list(author)).toMatchObject([{ kind: "comment", actor: "Cy Commenter", title: page.title, excerpt: "Question" }]);
    expect(await kinds(commenter)).toEqual([]);
    await reply(other, threadId, mentioning("Ping ", readerUser.id, authorUser.id));
    await announce();
    // The commenter wrote earlier; the reader is mentioned; the author is both watcher and mentioned.
    expect(await kinds(commenter)).toEqual(["reply"]);
    expect(await kinds(reader)).toEqual(["mention"]);
    expect(await kinds(author)).toEqual(["mention", "comment"]);
    expect((await list(reader))[0].path).toMatch(/#comment-/);
    expect(await countUnread(db(), author)).toBe(2);
    // Delivered again, nothing more.
    await db().update(outboxEvents).set({ status: "pending", deliveredAt: null, availableAt: sql`clock_timestamp()` });
    await announce();
    expect(await countUnread(db(), author)).toBe(2);
  });

  it("let a muted watcher hear only what names them, and an edit tells only the newly mentioned", async () => {
    const page = await publishedPage();
    await setPageWatch(db(), author, { pageId: page.id, watching: false });
    const { commentId } = await comment(commenter, page.id, mentioning("Hi ", readerUser.id));
    await announce();
    expect(await kinds(author)).toEqual([]);
    expect(await kinds(reader)).toEqual(["mention"]);
    await editComment(db(), commenter, { commentId, body: mentioning("Hi ", readerUser.id, authorUser.id), expectedVersion: 1 });
    await announce();
    expect(await kinds(reader)).toEqual(["mention"]);
    expect(await kinds(author)).toEqual(["mention"]);
  });

  it("disappear with the comment, the thread's visibility, or the page, and return with it", async () => {
    const page = await publishedPage();
    const draftThread = (await onDraft(author, page, "draft words")).threadId;
    await reply(other, draftThread, mentioning("See ", readerUser.id, commenterUser.id));
    await announce();
    // Mentioned on a thread they can't read.
    expect(await kinds(reader)).toEqual([]);
    expect(await kinds(author)).toEqual(["reply"]);
    const { commentId } = await comment(commenter, page.id, mentioning("Look ", readerUser.id));
    await announce();
    expect(await kinds(reader)).toEqual(["mention"]);
    await restrict(page, "view", [{ userId: authorUser.id }, { userId: commenterUser.id }, { userId: otherUser.id }]);
    expect(await countUnread(db(), reader)).toBe(0);
    await deleteComment(db(), commenter, { commentId, expectedVersion: 1 });
    expect(await db().select().from(notifications).where(eq(notifications.commentId, commentId))).toEqual([]);
  });

  it("are never made for someone who can't read the thread", async () => {
    const page = await publishedPage();
    const draftThread = (await onDraft(author, page, "draft words")).threadId;
    await reply(other, draftThread, mentioning("See ", readerUser.id));
    await announce();
    expect(await db().select().from(notifications).where(eq(notifications.userId, readerUser.id))).toEqual([]);
  });

  it("go when their thread goes back to editors only (C5)", async () => {
    const page = await publishedPage("Plain text");
    const { threadId } = await onDraft(author, page, "draft words");
    await write(author, page.id, marked([["Plain "], ["text", threadId]]));
    await publish(author, page.id);
    await reply(other, threadId, mentioning("See ", readerUser.id));
    await announce();
    expect(await kinds(reader)).toEqual(["mention"]);
    await edit(author, page.id, "Later");
    await publish(author, page.id);
    await removeVersions(db(), admin, { pageId: page.id, numbers: [3], reason: "other", note: null, deleteDiscarded: false, fileVersionIds: [] });
    expect(await kinds(reader)).toEqual([]);
    expect(await countUnread(db(), reader)).toBe(0);
  });

  it("are emailed by choice, without the comment's text", async () => {
    const page = await publishedPage();
    const mail: { to: string; subject: string; text: string }[] = [];
    await setMyPreferences(db(), author, { autoWatch: true, email: { ...DEFAULT_EMAIL, comment: true } });
    const { threadId } = await comment(commenter, page.id, words("Private thoughts"));
    await reply(author, threadId, words("Answer"));
    await announce(true);
    await dispatchOutbox(db(), notificationEventDefinitions, createNotificationEmailHandlers(db(), async (message) => void mail.push(message)), {
      events: ["notifications.email-due"],
    });
    expect(mail.map(({ subject }) => subject).sort()).toEqual([
      `Art Author replied to a comment thread on ${page.title}`,
      `Cy Commenter commented on ${page.title}`,
    ]);
    expect(JSON.stringify(mail)).not.toMatch(/Private|Answer/);
    const outbox = await db().select().from(outboxEvents);
    expect(JSON.stringify(outbox)).not.toMatch(/Private|Answer/);
  });
});

describe("pages that change", () => {
  it("trash hides comments, restore brings them back, and purging deletes everything", async () => {
    const page = await publishedPage();
    const { threadId, commentId } = await comment(commenter, page.id);
    await setReaction(db(), commenter, { pageId: page.id, commentId, emoji: "👍", on: true });
    await announce();
    let row = await pageRow(page.id);
    await trashPage(db(), author, { pageId: page.id, expectedVersion: row.version });
    await expect(shown(reader, page.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(reply(commenter, threadId)).rejects.toMatchObject({ code: "not_found" });
    await restorePage(db(), admin, { spaceId, pageId: page.id });
    expect((await shown(reader, page.id)).threads).toHaveLength(1);
    row = await pageRow(page.id);
    await trashPage(db(), author, { pageId: page.id, expectedVersion: row.version });
    await purgePage(db(), admin, { spaceId, pageId: page.id });
    for (const table of [commentThreads, comments, reactions]) {
      expect(await db().select().from(table).where(eq(table.pageId, page.id))).toEqual([]);
    }
  });

  it("copies get no comments, and no marks (D16)", async () => {
    const page = await publishedPage();
    const { threadId } = await onVersion(commenter, page, 2, 0, 0, 3);
    await write(author, page.id, marked([["The", threadId], [" quick"]]));
    await publish(author, page.id);
    const copy = await copyPage(db(), author, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    expect(JSON.stringify((await draftRow(copy.id)).content)).not.toContain("comment");
    expect((await shown(author, copy.id)).threads).toEqual([]);
  });

  it("anonymizing keeps comments under the new name, and mentions show it (D19)", async () => {
    const page = await publishedPage();
    await comment(commenter, page.id, mentioning("Hi ", otherUser.id));
    await comment(other, page.id, words("Mine"));
    const boss = await actorFor(await createUser({ admin: true }));
    await deactivateUser(db(), boss, otherUser.id);
    await anonymizeUser(db(), boss, otherUser.id);
    const listing = await shown(reader, page.id);
    expect(listing.threads.map(({ comments: [first] }) => first.author)).toEqual(["Cy Commenter", "Former user"]);
    expect(listing.people[otherUser.id]).toBe("Former user");
  });
});
