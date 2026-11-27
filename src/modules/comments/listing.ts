import { and, asc, eq, inArray } from "drizzle-orm";

import type { Database } from "@/db";
import { comments, commentThreads, pageDrafts, pageVersions, reactions, users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { readContent, type PageContent } from "@/modules/pages/content";
import { resolvePeople } from "@/modules/pages/page-people";
import { resolveLinks } from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";
import { getSpacePermissions } from "@/modules/permissions/space-access";

import { blockText, markedThreads, textblocks, type VersionAnchor } from "./anchors";
import {
  linkedPagesIn,
  mentionedIn,
  readCommentBody,
  type CommentBody,
} from "./comment-content";
import { readableThreads, type ThreadRow } from "./visible";

const NAMES_SHOWN = 20;

export type ShownReaction = { emoji: string; count: number; mine: boolean; names: string[] };

export type ShownComment = {
  id: string;
  author: string;
  authorId: string;
  body: CommentBody | null;
  createdAt: Date;
  editedAt: Date | null;
  version: number;
  mine: boolean;
  mayDelete: boolean;
  reactions: ShownReaction[];
};

/**
 * Where a thread is, for this view. "draft": started in the editor and never published, shown to
 * editors only. "detached": its text is gone (6.4).
 */
export type Place = "page" | "attached" | "detached" | "draft";

export type ShownThread = {
  id: string;
  kind: "page" | "inline";
  place: Place;
  quote: string | null;
  resolved: boolean;
  resolvedBy: string | null;
  comments: ShownComment[];
};

/** A reader's thread the editor should mark in the draft (C1). */
export type PendingAnchor = VersionAnchor & { threadId: string; text: string };

async function loadReactions(
  tx: Transaction,
  userId: string,
  pageId: string,
  commentIds: string[],
): Promise<Map<string | null, ShownReaction[]>> {
  const rows = await tx
    .select({
      commentId: reactions.commentId,
      emoji: reactions.emoji,
      userId: reactions.userId,
      name: users.name,
    })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .where(eq(reactions.pageId, pageId))
    .orderBy(asc(reactions.createdAt), asc(reactions.id));
  const wanted = new Set<string | null>([null, ...commentIds]);
  const found = new Map<string | null, ShownReaction[]>();
  for (const row of rows) {
    if (!wanted.has(row.commentId)) continue;
    const list = found.get(row.commentId) ?? [];
    let shown = list.find((item) => item.emoji === row.emoji);
    if (!shown) {
      shown = { emoji: row.emoji, count: 0, mine: false, names: [] };
      list.push(shown);
    }
    shown.count += 1;
    shown.mine ||= row.userId === userId;
    if (shown.names.length < NAMES_SHOWN) shown.names.push(row.name);
    found.set(row.commentId, list);
  }
  return found;
}

/** Which comments show (D8): deleted replies don't, nor a deleted first comment with none left. */
function shownRows<T extends { deletedAt: Date | null }>(rows: T[]): T[] {
  const [first, ...replies] = rows;
  const kept = replies.filter((row) => row.deletedAt === null);
  if (!first || (first.deletedAt !== null && kept.length === 0)) return [];
  return [first, ...kept];
}

function placeOf(
  thread: ThreadRow,
  view: "page" | "draft",
  current: number | null,
  draftMarks: Map<string, string> | undefined,
): Place {
  if (thread.kind === "page") return "page";
  const pending = thread.startedOn === "version" && thread.anchorVersion === current;
  if (view === "draft") {
    if (!draftMarks) return "attached";
    return draftMarks.has(thread.id) || pending ? "attached" : "detached";
  }
  if (thread.markedVersion === current || pending) return "attached";
  if (thread.startedOn === "draft" && thread.markedVersion === null) return "draft";
  return "detached";
}

/**
 * A page's comments that the actor may read. The page view shows threads as readers of the current
 * version see them. The editor's view needs edit, and shows inline threads as the draft has them.
 */
export async function listComments(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; view: "page" | "draft" },
) {
  return withTransaction(database, async (tx) => {
    const { user, page, permissions } = await requirePagePermission(
      tx,
      actor,
      input.pageId,
      input.view === "draft" ? "page.edit" : "page.view",
    );
    const mayComment = permissions.has("page.comment");
    const moderates = (await getSpacePermissions(tx, user.id, page.spaceId)).has(
      "space.remove-access",
    );
    const threads = await tx
      .select()
      .from(commentThreads)
      .where(
        and(
          eq(commentThreads.pageId, page.id),
          readableThreads(permissions),
          input.view === "draft" ? eq(commentThreads.kind, "inline") : undefined,
        ),
      )
      .orderBy(asc(commentThreads.createdAt), asc(commentThreads.id));
    const threadIds = threads.map(({ id }) => id);
    const rows = threadIds.length
      ? await tx
          .select({ comment: comments, author: users.name })
          .from(comments)
          .innerJoin(users, eq(users.id, comments.authorUserId))
          .where(inArray(comments.threadId, threadIds))
          .orderBy(asc(comments.createdAt), asc(comments.id))
      : [];
    const byThread = new Map<string, typeof rows>();
    for (const row of rows) {
      byThread.set(row.comment.threadId, [...(byThread.get(row.comment.threadId) ?? []), row]);
    }

    let draftContent: PageContent | undefined;
    if (input.view === "draft") {
      const [draft] = await tx
        .select({ content: pageDrafts.content, schemaVersion: pageDrafts.schemaVersion })
        .from(pageDrafts)
        .where(eq(pageDrafts.pageId, page.id));
      // An invalid draft has no content to read marks from.
      if (draft?.content) draftContent = readContent(draft.content, draft.schemaVersion);
    }
    const draftMarks = draftContent && markedThreads(draftContent);
    const resolvers = await resolvePeople(
      tx,
      user.organizationId,
      threads.flatMap(({ resolvedByUserId }) => (resolvedByUserId ? [resolvedByUserId] : [])),
    );

    const bodies = new Map<string, CommentBody>();
    for (const { comment } of rows) {
      if (comment.body !== null) bodies.set(comment.id, readCommentBody(comment.body, comment.schemaVersion));
    }
    const reactionsOf = await loadReactions(tx, user.id, page.id, [...bodies.keys()]);

    const shown: ShownThread[] = [];
    for (const thread of threads) {
      const visible = shownRows((byThread.get(thread.id) ?? []).map((row) => ({ ...row, deletedAt: row.comment.deletedAt })));
      if (visible.length === 0) continue;
      const place = placeOf(thread, input.view, page.currentVersion, draftMarks);
      const editorQuote = input.view === "draft" || place === "draft";
      shown.push({
        id: thread.id,
        kind: thread.kind,
        place,
        quote:
          thread.kind === "page"
            ? null
            : editorQuote
              ? (draftMarks?.get(thread.id) ?? thread.draftQuote ?? thread.publishedQuote)
              : thread.publishedQuote,
        resolved: thread.resolvedAt !== null,
        resolvedBy: thread.resolvedByUserId ? (resolvers[thread.resolvedByUserId] ?? null) : null,
        comments: visible.map(({ comment, author }) => {
          const mine = comment.authorUserId === user.id;
          return {
            id: comment.id,
            author,
            authorId: comment.authorUserId,
            body: bodies.get(comment.id) ?? null,
            createdAt: comment.createdAt,
            editedAt: comment.editedAt,
            version: comment.version,
            mine,
            mayDelete: comment.deletedAt === null && ((mine && mayComment) || moderates),
            reactions: reactionsOf.get(comment.id) ?? [],
          };
        }),
      });
    }

    const kept = [...bodies.values()];
    const shownThreadIds = new Set(shown.map(({ id }) => id));
    return {
      pageId: page.id,
      currentVersion: page.currentVersion,
      mayComment,
      mayStartOnDraft: mayComment && permissions.has("page.edit"),
      threads: shown,
      pageReactions: input.view === "page" ? (reactionsOf.get(null) ?? []) : [],
      people: await resolvePeople(tx, user.organizationId, [...new Set(kept.flatMap(mentionedIn))]),
      links: await resolveLinks(tx, user.id, [...new Set(kept.flatMap(linkedPagesIn))]),
      /** Open threads started on this version and not yet marked in it, to show where they are. */
      anchors: threads
        .filter(
          (thread) =>
            shownThreadIds.has(thread.id) &&
            thread.resolvedAt === null &&
            thread.startedOn === "version" &&
            thread.anchorVersion === page.currentVersion &&
            thread.markedVersion !== page.currentVersion,
        )
        .map((thread) => ({
          threadId: thread.id,
          block: thread.anchorBlock!,
          from: thread.anchorFrom!,
          to: thread.anchorTo!,
        })),
      pending: input.view === "draft" ? await pendingAnchors(tx, page, threads, draftMarks) : [],
    };
  });
}

/** Readers' threads on the current version that the draft doesn't mark yet. */
async function pendingAnchors(
  tx: Transaction,
  page: { id: string; currentVersion: number | null },
  threads: ThreadRow[],
  draftMarks: Map<string, string> | undefined,
): Promise<PendingAnchor[]> {
  const waiting = threads.filter(
    (thread) =>
      thread.startedOn === "version" &&
      thread.anchorVersion === page.currentVersion &&
      !draftMarks?.has(thread.id),
  );
  if (waiting.length === 0 || page.currentVersion === null) return [];
  const [version] = await tx
    .select({ content: pageVersions.content, schemaVersion: pageVersions.schemaVersion })
    .from(pageVersions)
    .where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, page.currentVersion)));
  const blocks = textblocks(readContent(version.content, version.schemaVersion));
  return waiting.flatMap((thread) => {
    const block = blocks[thread.anchorBlock!];
    return block
      ? [
          {
            threadId: thread.id,
            block: thread.anchorBlock!,
            from: thread.anchorFrom!,
            to: thread.anchorTo!,
            text: blockText(block),
          },
        ]
      : [];
  });
}

export type CommentListing = Awaited<ReturnType<typeof listComments>>;

