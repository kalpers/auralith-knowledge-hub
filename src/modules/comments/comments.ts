import { and, count, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/db";
import { comments, commentThreads, notifications, pageVersions, reactions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { autoWatch } from "@/modules/notifications/auto-watch";
import { announceComment } from "@/modules/notifications/notification-events";
import { readContent } from "@/modules/pages/content";
import { auditPage } from "@/modules/pages/page-audit";
import type { Actor, AuthorizedUser } from "@/modules/permissions/authorize";
import { requirePagePermission, type PageRow } from "@/modules/permissions/page-access";
import { getSpacePermissions } from "@/modules/permissions/space-access";
import { refreshCommentEntry } from "@/modules/search/entries";

import { isAnchorIn, quoteAt, readable, type VersionAnchor } from "./anchors";
import {
  COMMENT_SCHEMA_VERSION,
  mentionedIn,
  parseCommentBody,
  readCommentBody,
  type CommentBody,
} from "./comment-content";
import { requireComment, requireThread, type ThreadRow } from "./visible";

export const MAX_THREADS = 2_000;
export const MAX_IN_THREAD = 500;

/** Too many threads on the page, or comments in the thread (D20). */
export class CommentLimitError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

const anchorInput = z.strictObject({
  number: z.int().positive(),
  block: z.int().min(0).max(1_000_000),
  from: z.int().min(0).max(1_048_576),
  to: z.int().min(1).max(1_048_576),
});

async function requireRoomForThread(tx: Transaction, pageId: string): Promise<void> {
  const [{ total }] = await tx
    .select({ total: count() })
    .from(commentThreads)
    .where(eq(commentThreads.pageId, pageId));
  if (total >= MAX_THREADS) throw new CommentLimitError();
}

/** Adds a comment, watches the page for its writer (D14) and tells people after commit (D11). */
async function addComment(
  tx: Transaction,
  user: AuthorizedUser,
  page: PageRow,
  thread: Pick<ThreadRow, "id">,
  body: CommentBody,
): Promise<string> {
  const [{ total }] = await tx
    .select({ total: count() })
    .from(comments)
    .where(eq(comments.threadId, thread.id));
  if (total >= MAX_IN_THREAD) throw new CommentLimitError();
  const [comment] = await tx
    .insert(comments)
    .values({
      organizationId: page.organizationId,
      threadId: thread.id,
      pageId: page.id,
      authorUserId: user.id,
      body,
      schemaVersion: COMMENT_SCHEMA_VERSION,
    })
    .returning({ id: comments.id });
  await refreshCommentEntry(tx, comment.id);
  await autoWatch(tx, page, [user.id]);
  await announceComment(tx, page, { commentId: comment.id, mentioned: mentionedIn(body), edited: false });
  return comment.id;
}

async function newThread(
  tx: Transaction,
  user: AuthorizedUser,
  page: PageRow,
  values: Omit<typeof commentThreads.$inferInsert, "organizationId" | "pageId" | "createdByUserId">,
): Promise<string> {
  await requireRoomForThread(tx, page.id);
  const [thread] = await tx
    .insert(commentThreads)
    .values({ ...values, organizationId: page.organizationId, pageId: page.id, createdByUserId: user.id })
    .returning({ id: commentThreads.id });
  return thread.id;
}

/** A comment at the bottom of the page (6.1). */
export async function addPageComment(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; body: unknown; key: string },
): Promise<{ threadId: string; commentId: string }> {
  return withTransaction(database, async (tx) => {
    const authorize = () =>
      requirePagePermission(tx, actor, input.pageId, "page.comment", { lock: "page" });
    const { user, page } = await authorize();
    const body = parseCommentBody(input.body);
    return runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "comments.add",
      key: input.key,
      input: { pageId: page.id, body },
      authorize: async () => void (await authorize()),
      execute: async () => {
        const threadId = await newThread(tx, user, page, { kind: "page" });
        return { threadId, commentId: await addComment(tx, user, page, { id: threadId }, body) };
      },
    });
  });
}

/**
 * An inline thread. On a version, a reader's selection of its text (C1). On the draft, someone
 * editing, who then adds the mark there; its quote is shown to editors only (C2).
 */
export async function startInlineThread(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    body: unknown;
    key: string;
    on: { type: "version"; anchor: VersionAnchor & { number: number } } | { type: "draft"; quote: string };
  },
): Promise<{ threadId: string; commentId: string }> {
  return withTransaction(database, async (tx) => {
    const authorize = async () => {
      const authorized = await requirePagePermission(tx, actor, input.pageId, "page.comment", {
        lock: "page",
      });
      if (input.on.type === "draft" && !authorized.permissions.has("page.edit")) {
        throw new AppError("forbidden");
      }
      return authorized;
    };
    const { user, page } = await authorize();
    const body = parseCommentBody(input.body);
    const values = await inlineValues(tx, page, input.on);
    return runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "comments.start-inline",
      key: input.key,
      input: { pageId: page.id, body, on: input.on },
      authorize: async () => void (await authorize()),
      execute: async () => {
        const threadId = await newThread(tx, user, page, values);
        return { threadId, commentId: await addComment(tx, user, page, { id: threadId }, body) };
      },
    });
  });
}

async function inlineValues(
  tx: Transaction,
  page: PageRow,
  on: { type: "version"; anchor: VersionAnchor & { number: number } } | { type: "draft"; quote: string },
) {
  if (on.type === "draft") {
    const quote = readable(z.string().max(10_000).parse(on.quote));
    if (quote === "") throw new AppError("validation_failed");
    return { kind: "inline" as const, startedOn: "draft" as const, draftQuote: quote };
  }
  const anchor = anchorInput.parse(on.anchor);
  // Only the version readers see now.
  if (anchor.number !== page.currentVersion) throw new AppError("conflict");
  const [version] = await tx
    .select({ content: pageVersions.content, schemaVersion: pageVersions.schemaVersion })
    .from(pageVersions)
    .where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, anchor.number)));
  const content = readContent(version.content, version.schemaVersion);
  if (!isAnchorIn(content, anchor)) throw new AppError("validation_failed");
  return {
    kind: "inline" as const,
    startedOn: "version" as const,
    anchorVersion: anchor.number,
    anchorBlock: anchor.block,
    anchorFrom: anchor.from,
    anchorTo: anchor.to,
    // Published text, taken on the server.
    publishedQuote: quoteAt(content, anchor),
  };
}

/** Adds to a thread. Replying to a resolved one reopens it (D7). */
export async function replyToThread(
  database: Database,
  actor: Actor | null,
  input: { threadId: string; body: unknown; key: string },
): Promise<{ commentId: string }> {
  return withTransaction(database, async (tx) => {
    const authorize = () => requireThread(tx, actor, input.threadId, "page.comment");
    const { user, page, thread } = await authorize();
    const body = parseCommentBody(input.body);
    return runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "comments.reply",
      key: input.key,
      input: { threadId: thread.id, body },
      authorize: async () => void (await authorize()),
      execute: async () => {
        const commentId = await addComment(tx, user, page, thread, body);
        if (thread.resolvedAt) {
          await tx
            .update(commentThreads)
            .set({ resolvedAt: null, resolvedByUserId: null })
            .where(eq(commentThreads.id, thread.id));
        }
        return { commentId };
      },
    });
  });
}

/** Authors only. Earlier text isn't kept (D8). People newly mentioned are told. */
export async function editComment(
  database: Database,
  actor: Actor | null,
  input: { commentId: string; body: unknown; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page, comment } = await requireComment(tx, actor, input.commentId, "page.comment");
    if (comment.authorUserId !== user.id) throw new AppError("forbidden");
    if (comment.version !== input.expectedVersion) throw new AppError("conflict");
    const body = parseCommentBody(input.body);
    const before = new Set(mentionedIn(readCommentBody(comment.body, comment.schemaVersion)));
    await tx
      .update(comments)
      .set({
        body,
        schemaVersion: COMMENT_SCHEMA_VERSION,
        editedAt: sql`clock_timestamp()`,
        version: sql`${comments.version} + 1`,
      })
      .where(eq(comments.id, comment.id));
    await refreshCommentEntry(tx, comment.id);
    const added = mentionedIn(body).filter((userId) => !before.has(userId));
    if (added.length > 0) {
      await announceComment(tx, page, { commentId: comment.id, mentioned: added, edited: true });
    }
  });
}

/**
 * Authors delete their own. Space admins delete anyone's, if they can view the page, also in an
 * archived space (C3, D18). That is audited without the text. Replies stay.
 */
export async function deleteComment(
  database: Database,
  actor: Actor | null,
  input: { commentId: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page, comment, permissions } = await requireComment(
      tx,
      actor,
      input.commentId,
      "page.view",
    );
    const own = comment.authorUserId === user.id;
    if (own && !permissions.has("page.comment")) throw new AppError("forbidden");
    if (!own) {
      const space = await getSpacePermissions(tx, user.id, page.spaceId);
      if (!space.has("space.remove-access")) throw new AppError("forbidden");
    }
    if (comment.version !== input.expectedVersion) throw new AppError("conflict");
    await tx
      .update(comments)
      .set({
        body: null,
        deletedAt: sql`clock_timestamp()`,
        deletedByUserId: user.id,
        version: sql`${comments.version} + 1`,
      })
      .where(eq(comments.id, comment.id));
    await refreshCommentEntry(tx, comment.id);
    await tx.delete(reactions).where(eq(reactions.commentId, comment.id));
    await tx.delete(notifications).where(eq(notifications.commentId, comment.id));
    if (!own) {
      await auditPage(tx, actor!, page, "pages.comment-deleted", {
        commentId: comment.id,
        authorUserId: comment.authorUserId,
      });
    }
  });
}

async function setResolved(
  database: Database,
  actor: Actor | null,
  threadId: string,
  resolved: boolean,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, thread } = await requireThread(tx, actor, threadId, "page.comment");
    if (thread.kind !== "inline") throw new AppError("validation_failed");
    await tx
      .update(commentThreads)
      .set(
        resolved
          ? { resolvedAt: sql`coalesce(${commentThreads.resolvedAt}, clock_timestamp())`, resolvedByUserId: sql`coalesce(${commentThreads.resolvedByUserId}, ${user.id}::uuid)` }
          : { resolvedAt: null, resolvedByUserId: null },
      )
      .where(eq(commentThreads.id, thread.id));
  });
}

/** Anyone who can comment (6.3). Not audited. */
export async function resolveThread(database: Database, actor: Actor | null, input: { threadId: string }) {
  await setResolved(database, actor, input.threadId, true);
}

export async function reopenThread(database: Database, actor: Actor | null, input: { threadId: string }) {
  await setResolved(database, actor, input.threadId, false);
}
