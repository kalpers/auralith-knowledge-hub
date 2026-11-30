"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import { runAction } from "@/http/run-action";
import {
  addPageComment,
  deleteComment,
  editComment,
  replyToThread,
  reopenThread,
  resolveThread,
  startInlineThread,
} from "@/modules/comments/comments";
import { listComments } from "@/modules/comments/listing";
import { setReaction } from "@/modules/comments/reactions";

const keyInput = z.string().min(16).max(100);
const bodyInput = z.unknown();

const refresh = () => revalidatePath("/spaces", "layout");

const tooMany = {
  validation_failed:
    "Not sent. Check the comment isn't empty or too long. A page holds up to 2,000 threads, and a thread 500 comments.",
  conflict: "The page was published again. Reload and select the text again.",
};
const changed = {
  conflict: "This comment was changed elsewhere. Reload and try again.",
  not_found: "This comment is no longer here.",
};

const pageCommentInput = z.object({ pageId: z.uuid(), body: bodyInput, key: keyInput });

export async function addPageCommentAction(input: unknown) {
  return runAction(async (actor) => {
    const { threadId } = await addPageComment(getDatabase(), actor, pageCommentInput.parse(input));
    refresh();
    return { message: "Comment added.", threadId };
  }, tooMany, { person: "comment" });
}

const inlineInput = z.object({
  pageId: z.uuid(),
  body: bodyInput,
  key: keyInput,
  on: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("version"),
      anchor: z.object({ number: z.int(), block: z.int(), from: z.int(), to: z.int() }),
    }),
    z.object({ type: z.literal("draft"), quote: z.string().max(10_000) }),
  ]),
});

export async function startInlineThreadAction(input: unknown) {
  return runAction(async (actor) => {
    const { threadId } = await startInlineThread(getDatabase(), actor, inlineInput.parse(input));
    refresh();
    return { message: "Comment added.", threadId };
  }, tooMany, { person: "comment" });
}

const replyInput = z.object({ threadId: z.uuid(), body: bodyInput, key: keyInput });

export async function replyAction(input: unknown) {
  return runAction(async (actor) => {
    await replyToThread(getDatabase(), actor, replyInput.parse(input));
    refresh();
    return { message: "Reply added." };
  }, { ...tooMany, not_found: "This thread is no longer here." }, { person: "comment" });
}

const editInput = z.object({ commentId: z.uuid(), body: bodyInput, expectedVersion: z.int() });

export async function editCommentAction(input: unknown) {
  return runAction(async (actor) => {
    await editComment(getDatabase(), actor, editInput.parse(input));
    refresh();
    return { message: "Comment saved." };
  }, { ...changed, validation_failed: "Not saved. Check the comment isn't empty or too long." }, { person: "comment" });
}

const deleteInput = z.object({ commentId: z.uuid(), expectedVersion: z.int() });

export async function deleteCommentAction(input: unknown) {
  return runAction(async (actor) => {
    await deleteComment(getDatabase(), actor, deleteInput.parse(input));
    refresh();
    return { message: "Comment deleted." };
  }, changed);
}

const resolveInput = z.object({ threadId: z.uuid(), resolved: z.boolean() });

export async function resolveThreadAction(input: unknown) {
  return runAction(async (actor) => {
    const { threadId, resolved } = resolveInput.parse(input);
    await (resolved ? resolveThread : reopenThread)(getDatabase(), actor, { threadId });
    refresh();
    return { message: resolved ? "Resolved." : "Reopened." };
  }, { not_found: "This thread is no longer here." });
}

const reactionInput = z.object({
  pageId: z.uuid(),
  commentId: z.uuid().nullable(),
  emoji: z.string().max(32),
  on: z.boolean(),
});

export async function setReactionAction(input: unknown) {
  return runAction(async (actor) => {
    await setReaction(getDatabase(), actor, reactionInput.parse(input));
    refresh();
    return { message: "" };
  }, { validation_failed: "This can't be added. An item holds up to 20 different emoji." });
}

/** For the editor's comment panel. */
export async function draftCommentsAction(input: unknown) {
  return runAction(async (actor) => {
    const { pageId } = z.object({ pageId: z.uuid() }).parse(input);
    return { message: "", comments: await listComments(getDatabase(), actor, { pageId, view: "draft" }) };
  });
}
