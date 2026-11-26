import { and, countDistinct, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/db";
import { reactions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";

import { requireComment } from "./visible";

/** Different emoji on one page or comment (D9). */
export const MAX_EMOJI_PER_ITEM = 20;

let known: Promise<Set<string>> | undefined;

/** The emoji the picker offers, without parts of flags. */
async function loadKnown(): Promise<Set<string>> {
  const { default: compact } = await import("emojibase-data/en/compact.json");
  return new Set(
    (compact as { label: string; unicode: string }[])
      .filter(({ label }) => !label.startsWith("regional indicator"))
      .map(({ unicode }) => unicode),
  );
}

export async function isKnownEmoji(value: string): Promise<boolean> {
  known ??= loadKnown();
  return (await known).has(value);
}

/** Too many different emoji on the item already. */
export class ReactionLimitError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

const input = z.strictObject({
  pageId: z.uuid(),
  commentId: z.uuid().nullable(),
  emoji: z.string().min(1).max(32),
  on: z.boolean(),
});

/**
 * Adds or removes the actor's own reaction on a page or a comment, by anyone who can comment.
 * Doing it twice changes nothing more. Nobody is told.
 */
export async function setReaction(
  database: Database,
  actor: Actor | null,
  value: z.input<typeof input>,
): Promise<void> {
  const { pageId, commentId, emoji, on } = input.parse(value);
  await withTransaction(database, async (tx) => {
    const { user, page } = commentId
      ? await requireComment(tx, actor, commentId, "page.comment")
      : await requirePagePermission(tx, actor, pageId, "page.comment", { lock: "page" });
    if (page.id !== pageId) throw new AppError("not_found");
    if (!(await isKnownEmoji(emoji))) throw new AppError("validation_failed");
    const target = and(
      eq(reactions.pageId, page.id),
      commentId ? eq(reactions.commentId, commentId) : isNull(reactions.commentId),
    );
    if (!on) {
      await tx
        .delete(reactions)
        .where(and(target, eq(reactions.userId, user.id), eq(reactions.emoji, emoji)));
      return;
    }
    const [{ kinds, has }] = await tx
      .select({
        kinds: countDistinct(reactions.emoji),
        has: sql<boolean>`coalesce(bool_or(${reactions.emoji} = ${emoji}), false)`,
      })
      .from(reactions)
      .where(target);
    if (!has && kinds >= MAX_EMOJI_PER_ITEM) throw new ReactionLimitError();
    await tx
      .insert(reactions)
      .values({ organizationId: page.organizationId, pageId: page.id, commentId, userId: user.id, emoji })
      .onConflictDoNothing();
  });
}
