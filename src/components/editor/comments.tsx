"use client";

import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useImperativeHandle, useState, type Ref } from "react";

import { draftCommentsAction, startInlineThreadAction } from "@/app/comments/actions";
import { editorBlocks, findAnchor } from "@/modules/comments/anchors";
import type { CommentListing, PendingAnchor } from "@/modules/comments/listing";

import { CommentEditor } from "../comment-editor";
import { CommentsChanged, InlineThreads } from "../page-comments";
import { ToolButton } from "./toolbar";

/** Marks readers' threads in the draft (C1). Marking again changes nothing. */
export function markPending(editor: Editor, pending: PendingAnchor[]): void {
  if (pending.length === 0 || !editor.isEditable) return;
  const blocks = editorBlocks(editor.state.doc);
  const type = editor.schema.marks.comment;
  const { tr } = editor.state;
  for (const anchor of pending) {
    const found = findAnchor(blocks, anchor);
    if (found) tr.addMark(found.from, found.to, type.create({ threadId: anchor.threadId }));
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
}

export type EditorCommentsHandle = { markPending: () => Promise<void> };

/** Inline threads on the draft, beside the editor (D23). Only for people who can edit. */
export function EditorComments(props: {
  pageId: string;
  editor: Editor | null;
  usable: boolean;
  handle: Ref<EditorCommentsHandle>;
}) {
  const { editor, pageId } = props;
  const [listing, setListing] = useState<CommentListing>();
  const [message, setMessage] = useState("");
  const [active, setActive] = useState<string>();
  const [starting, setStarting] = useState<{ from: number; to: number; quote: string }>();
  const [, setSelectionChanged] = useState(0);

  const load = useCallback(async () => {
    const result = await draftCommentsAction({ pageId }).catch(() => undefined);
    if (result?.status !== "done" || !result.comments) {
      setMessage("Comments can't be shown now.");
      return undefined;
    }
    setMessage("");
    setListing(result.comments);
    return result.comments;
  }, [pageId]);

  const markNow = useCallback(async () => {
    const loaded = await load();
    if (loaded && editor && !editor.isDestroyed) markPending(editor, loaded.pending);
  }, [editor, load]);
  useImperativeHandle(props.handle, () => ({ markPending: markNow }), [markNow]);

  // Readers' threads are marked once the draft has arrived.
  useEffect(() => {
    if (props.usable) void Promise.resolve().then(markNow);
  }, [props.usable, markNow]);

  useEffect(() => {
    if (!editor) return;
    const update = () => setSelectionChanged((count) => count + 1);
    const open = (event: MouseEvent) => {
      const threadId = (event.target as Element | null)?.closest("[data-comment]")?.getAttribute("data-comment");
      if (threadId) setActive(threadId);
    };
    editor.on("selectionUpdate", update);
    editor.view.dom.addEventListener("click", open);
    return () => {
      editor.off("selectionUpdate", update);
      editor.view.dom.removeEventListener("click", open);
    };
  }, [editor]);

  const highlighted = (listing?.threads ?? [])
    .filter((thread) => thread.place === "attached" && !thread.resolved)
    .map(({ id }) => id);
  const selection = editor?.state.selection;
  const selectedText =
    selection && !selection.empty ? editor.state.doc.textBetween(selection.from, selection.to, " ") : "";

  return (
    <CommentsChanged.Provider value={() => void load()}>
      <section aria-label="Comments on the draft" className="my-4">
        <h2 className="text-lg font-semibold">Comments on the text</h2>
        <style>
          {highlighted
            .map((id) => `.ProseMirror [data-comment="${id}"]{background:var(--soft-yellow);border-bottom:2px solid var(--text-orange)}`)
            .concat(active ? [`.ProseMirror [data-comment="${active}"]{background:color-mix(in srgb,var(--soft-yellow),var(--text-yellow) 25%)}`] : [])
            .join("\n")}
        </style>
        {message && <p role="alert">{message}</p>}
        {listing?.mayStartOnDraft && props.usable && !starting && (
          <ToolButton
            disabled={selectedText.trim() === ""}
            onClick={() => setStarting({ from: selection!.from, to: selection!.to, quote: selectedText })}
          >
            Comment on the selected text
          </ToolButton>
        )}
        {starting && listing && (
          <div className="my-2 rounded-lg border border-line p-4">
            <blockquote className="border-l-4 pl-2 text-sm">&quot;{starting.quote}&quot;</blockquote>
            <p className="text-sm">Only people who can edit see this until the text is published.</p>
            <CommentEditor
              pageId={pageId}
              label="Comment on the selected text"
              submit="Comment"
              onCancel={() => setStarting(undefined)}
              onSubmit={async (body, key) => {
                const result = await startInlineThreadAction({
                  pageId,
                  body,
                  key,
                  on: { type: "draft", quote: starting.quote },
                });
                if (result.status === "failed") return result.message;
                if (result.status === "done" && result.threadId && editor && !editor.isDestroyed) {
                  editor
                    .chain()
                    .setTextSelection({ from: starting.from, to: starting.to })
                    .setMark("comment", { threadId: result.threadId })
                    .run();
                  setActive(result.threadId);
                }
                setStarting(undefined);
                await load();
                return undefined;
              }}
            />
          </div>
        )}
        {listing && (
          <InlineThreads
            listing={listing}
            active={active}
            onShow={(threadId) => {
              setActive(threadId);
              editor?.view.dom.querySelector(`[data-comment="${threadId}"]`)?.scrollIntoView({ block: "center" });
            }}
          />
        )}
        {listing && listing.threads.length === 0 && <p>No comments on the text yet.</p>}
      </section>
    </CommentsChanged.Provider>
  );
}
