"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";

import {
  addPageCommentAction,
  deleteCommentAction,
  editCommentAction,
  replyAction,
  resolveThreadAction,
  setReactionAction,
  startInlineThreadAction,
} from "@/app/comments/actions";
import type { ActionState } from "@/http/action-state";
import type { CommentListing, ShownComment, ShownReaction, ShownThread } from "@/modules/comments/listing";

import { CommentBody } from "./comment-body";
import { CommentEditor } from "./comment-editor";
import { loadEmoji, searchEmoji } from "./editor/emoji";
import { ToolButton } from "./editor/toolbar";
import { formatTime } from "@/components/dates";

type Listing = Pick<CommentListing, "pageId" | "threads" | "people" | "links" | "mayComment">;

/** Shows the result of a change: the page loads again, or the editor's panel asks again. */
export const CommentsChanged = createContext<(() => void) | undefined>(undefined);

function useChanged(): () => void {
  const router = useRouter();
  const changed = useContext(CommentsChanged);
  return changed ?? (() => router.refresh());
}

const failed = (result: ActionState) =>
  result.status === "failed" ? result.message : undefined;

const when = (date: Date) => formatTime(new Date(date));

/** Common reactions, offered first. Any emoji from the list can be found by name. */
const QUICK = ["👍", "❤️", "🎉", "😄", "👀", "✅"];

function Reactions(props: {
  pageId: string;
  commentId: string | null;
  reactions: ShownReaction[];
  mayReact: boolean;
  label: string;
}) {
  const refresh = useChanged();
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ character: string; label: string }[]>([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (query.trim().length < 2) return;
    let current = true;
    void loadEmoji().then((all) => {
      if (current) setFound(searchEmoji(all, query, 8));
    });
    return () => {
      current = false;
    };
  }, [query]);

  async function toggle(emoji: string, on: boolean) {
    setMessage("");
    const result = await setReactionAction({ pageId: props.pageId, commentId: props.commentId, emoji, on });
    const failure = failed(result);
    if (failure) setMessage(failure);
    else refresh();
  }

  return (
    <div className="my-1">
      <ul aria-label={`Reactions to ${props.label}`} className="flex flex-wrap gap-1">
        {props.reactions.map((reaction) => (
          <li key={reaction.emoji}>
            <button
              type="button"
              aria-pressed={reaction.mine}
              disabled={!props.mayReact}
              title={reaction.names.join(", ") + (reaction.count > reaction.names.length ? ", and others" : "")}
              aria-label={`${reaction.emoji} ${reaction.count}, from ${reaction.names.join(", ")}`}
              onClick={() => void toggle(reaction.emoji, !reaction.mine)}
              className={`rounded-full border px-2 py-0.5 text-sm ${reaction.mine ? "border-accent bg-accent-soft" : "border-line hover:bg-hover"}`}
            >
              {reaction.emoji} {reaction.count}
            </button>
          </li>
        ))}
        {props.mayReact && (
          <li>
            <ToolButton onClick={() => setChoosing(!choosing)}>React</ToolButton>
          </li>
        )}
      </ul>
      {choosing && (
        <div role="group" aria-label="Choose a reaction" className="my-1 flex flex-wrap items-center gap-1">
          {QUICK.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="rounded-md border border-line px-2 py-0.5 hover:bg-hover"
              aria-label={`React with ${emoji}`}
              onClick={() => {
                setChoosing(false);
                void toggle(emoji, true);
              }}
            >
              {emoji}
            </button>
          ))}
          <input
            autoComplete="off"
            aria-label="Find an emoji"
            placeholder="Find an emoji"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="rounded-md border border-control bg-canvas px-2 py-1"
          />
          {query.trim().length >= 2 &&
            found.map(({ character, label }) => (
              <button
                key={character}
                type="button"
                className="rounded-md border border-line px-2 py-0.5 hover:bg-hover"
                aria-label={`React with ${label}`}
                onClick={() => {
                  setChoosing(false);
                  setQuery("");
                  void toggle(character, true);
                }}
              >
                {character}
              </button>
            ))}
        </div>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  );
}

function CommentItem(props: { listing: Listing; comment: ShownComment; first: boolean }) {
  const { listing, comment } = props;
  const refresh = useChanged();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");

  if (!comment.body) {
    return (
      <li id={`comment-${comment.id}`} className="my-2 italic">
        Comment deleted.
      </li>
    );
  }
  const label = `comment by ${comment.author}`;
  return (
    <li id={`comment-${comment.id}`} className="my-3 border-l-2 border-line pl-3 first:mt-0" aria-label={`Comment by ${comment.author}`}>
      <p className="text-sm text-muted">
        <strong className="text-fg">
          <Link href={`/people/${comment.authorId}`} className="hover:underline">{comment.author}</Link>
        </strong> <time dateTime={new Date(comment.createdAt).toISOString()}>{when(comment.createdAt)}</time>
        {comment.editedAt && <span> (edited {when(comment.editedAt)})</span>}
      </p>
      {editing ? (
        <CommentEditor
          pageId={listing.pageId}
          label="Edit comment"
          submit="Save"
          initial={comment.body}
          people={listing.people}
          onCancel={() => setEditing(false)}
          onSubmit={async (body) => {
            const result = await editCommentAction({
              commentId: comment.id,
              body,
              expectedVersion: comment.version,
            });
            const failure = failed(result);
            if (!failure) {
              setEditing(false);
              refresh();
            }
            return failure;
          }}
        />
      ) : (
        <CommentBody body={comment.body} people={listing.people} links={listing.links} />
      )}
      <Reactions
        pageId={listing.pageId}
        commentId={comment.id}
        reactions={comment.reactions}
        mayReact={listing.mayComment}
        label={label}
      />
      {!editing && (
        <p className="flex gap-2">
          {comment.mine && listing.mayComment && <ToolButton onClick={() => setEditing(true)}>Edit</ToolButton>}
          {comment.mayDelete && !confirming && <ToolButton onClick={() => setConfirming(true)}>Delete</ToolButton>}
        </p>
      )}
      {confirming && (
        <div role="group" aria-label="Confirm" className="my-2 rounded-lg border border-line p-4">
          <p role="alert">
            {comment.mine ? "Delete your comment?" : `Delete ${comment.author}'s comment? This is recorded.`}
            {props.first && " Replies stay."}
          </p>
          <p className="mt-1 flex gap-2">
            <ToolButton
              onClick={() =>
                void deleteCommentAction({ commentId: comment.id, expectedVersion: comment.version }).then(
                  (result) => {
                    setConfirming(false);
                    const failure = failed(result);
                    if (failure) setMessage(failure);
                    else refresh();
                  },
                )
              }
            >
              Delete comment
            </ToolButton>
            <ToolButton onClick={() => setConfirming(false)}>Cancel</ToolButton>
          </p>
        </div>
      )}
      {message && <p role="alert">{message}</p>}
    </li>
  );
}

const PLACE_TEXT: Record<ShownThread["place"], string> = {
  page: "",
  attached: "",
  detached: "The text this was on has been changed or deleted.",
  draft: "On unpublished text. Only people who can edit see this until it is published.",
};

export function CommentThread(props: {
  listing: Listing;
  thread: ShownThread;
  active?: boolean;
  onShow?: () => void;
}) {
  const { listing, thread } = props;
  const refresh = useChanged();
  const [replying, setReplying] = useState(false);
  const [message, setMessage] = useState("");
  const first = thread.comments[0];
  const title =
    thread.kind === "page" ? `Comment by ${first.author}` : `Comment on "${thread.quote || "removed text"}"`;

  async function setResolved(resolved: boolean) {
    const failure = failed(await resolveThreadAction({ threadId: thread.id, resolved }));
    if (failure) setMessage(failure);
    else refresh();
  }

  return (
    <article
      aria-label={title}
      id={`thread-${thread.id}`}
      className="comment-thread my-3 rounded-lg border border-line bg-raised p-4"
      data-active={props.active ? "" : undefined}
    >
      {thread.kind === "inline" && (
        <blockquote className="mb-2 border-l-4 border-warning pl-3 text-sm text-muted">
          {thread.quote ? `"${thread.quote}"` : "The text this was on was removed."}
        </blockquote>
      )}
      {PLACE_TEXT[thread.place] && <p className="text-sm">{PLACE_TEXT[thread.place]}</p>}
      {thread.resolved && <p className="text-sm">Resolved{thread.resolvedBy && ` by ${thread.resolvedBy}`}.</p>}
      <ul>
        {thread.comments.map((comment, index) => (
          <CommentItem key={comment.id} listing={listing} comment={comment} first={index === 0} />
        ))}
      </ul>
      {listing.mayComment && (
        <p className="flex flex-wrap gap-2">
          {!replying && <ToolButton onClick={() => setReplying(true)}>Reply</ToolButton>}
          {thread.kind === "inline" &&
            (thread.resolved ? (
              <ToolButton onClick={() => void setResolved(false)}>Reopen</ToolButton>
            ) : (
              <ToolButton onClick={() => void setResolved(true)}>Resolve</ToolButton>
            ))}
          {props.onShow && thread.place === "attached" && !thread.resolved && (
            <ToolButton onClick={props.onShow}>Show in text</ToolButton>
          )}
        </p>
      )}
      {replying && (
        <CommentEditor
          pageId={listing.pageId}
          label="Reply"
          submit="Send reply"
          people={listing.people}
          onCancel={() => setReplying(false)}
          onSubmit={async (body, key) => {
            const failure = failed(await replyAction({ threadId: thread.id, body, key }));
            if (!failure) {
              setReplying(false);
              refresh();
            }
            return failure;
          }}
        />
      )}
      {message && <p role="alert">{message}</p>}
    </article>
  );
}

/** Groups inline threads as the plan's screens do: open on the text, detached, on the draft, resolved. */
export function InlineThreads(props: {
  listing: Listing;
  active?: string;
  onShow?: (threadId: string) => void;
}) {
  const inline = props.listing.threads.filter(({ kind }) => kind === "inline");
  const groups: [string, ShownThread[]][] = [
    ["On the text", inline.filter((thread) => !thread.resolved && thread.place === "attached")],
    ["On unpublished text", inline.filter((thread) => !thread.resolved && thread.place === "draft")],
    ["Detached", inline.filter((thread) => !thread.resolved && thread.place === "detached")],
    ["Resolved", inline.filter((thread) => thread.resolved)],
  ];
  return groups
    .filter(([, threads]) => threads.length > 0)
    .map(([name, threads]) => (
      <section key={name} aria-label={`Inline comments: ${name}`}>
        <h3 className="mt-4 text-sm font-semibold tracking-wide text-muted uppercase">{name}</h3>
        {threads.map((thread) => (
          <CommentThread
            key={thread.id}
            listing={props.listing}
            thread={thread}
            active={props.active === thread.id}
            onShow={props.onShow && (() => props.onShow!(thread.id))}
          />
        ))}
      </section>
    ));
}

type Selected = { block: number; from: number; to: number; quote: string } | { refused: string };

/** The size of a node in places, as `modules/comments/anchors.ts` counts them. */
function sizeOf(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0;
  if (!(node instanceof Element)) return 0;
  if (node.hasAttribute("data-atom") || node.tagName === "BR") return 1;
  let total = 0;
  for (const child of node.childNodes) total += sizeOf(child);
  return total;
}

/** Counts places in a block up to a point in it. A point inside a person or status counts its start. */
function placeIn(block: Element, container: Node, offset: number): number {
  let total = 0;
  const walk = (node: Node): boolean => {
    if (node === container) {
      if (node.nodeType === Node.TEXT_NODE) total += offset;
      else for (let index = 0; index < offset; index += 1) total += sizeOf(node.childNodes[index]);
      return true;
    }
    if (node instanceof Element && (node.hasAttribute("data-atom") || node.tagName === "BR")) {
      if (node.contains(container)) return true;
      total += 1;
      return false;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      total += node.textContent?.length ?? 0;
      return false;
    }
    for (const child of node.childNodes) if (walk(child)) return true;
    return false;
  };
  for (const child of block.childNodes) if (walk(child)) break;
  return total;
}

function readSelection(article: Element): Selected | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  if (!article.contains(range.commonAncestorContainer)) return undefined;
  const blockOf = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest("[data-block]");
  const start = blockOf(range.startContainer);
  const end = blockOf(range.endContainer);
  if (!start || start !== end || !article.contains(start)) {
    return { refused: "Select text within one paragraph or heading to comment on it." };
  }
  const from = placeIn(start, range.startContainer, range.startOffset);
  const to = placeIn(start, range.endContainer, range.endOffset);
  const quote = range.toString().replace(/\s+/g, " ").trim();
  if (to <= from || quote === "") return undefined;
  return { block: Number(start.getAttribute("data-block")), from, to, quote };
}

/** Comments on the published page: page comments, inline threads and reactions. */
export function PageComments(props: {
  listing: CommentListing;
  articleId: string;
  mayEdit: boolean;
}) {
  const { listing } = props;
  const refresh = useChanged();
  const [selected, setSelected] = useState<Selected>();
  const [starting, setStarting] = useState<Exclude<Selected, { refused: string }>>();
  const [active, setActive] = useState<string>();
  const pageThreads = listing.threads.filter(({ kind }) => kind === "page");
  const mayStart = listing.mayComment && listing.currentVersion !== null;

  useEffect(() => {
    const article = document.getElementById(props.articleId);
    if (!article) return;
    const choose = () => {
      if (mayStart) setSelected(readSelection(article));
    };
    const open = (event: MouseEvent) => {
      const mark = (event.target as Element | null)?.closest("[data-thread]");
      const threadId = mark?.getAttribute("data-thread");
      if (!threadId) return;
      setActive(threadId);
      document.getElementById(`thread-${threadId}`)?.scrollIntoView({ block: "nearest" });
    };
    document.addEventListener("selectionchange", choose);
    article.addEventListener("click", open);
    return () => {
      document.removeEventListener("selectionchange", choose);
      article.removeEventListener("click", open);
    };
  }, [props.articleId, mayStart]);

  // The highlight of the chosen thread stands out.
  useEffect(() => {
    const article = document.getElementById(props.articleId);
    for (const mark of article?.querySelectorAll("[data-thread]") ?? []) {
      mark.toggleAttribute("data-active", mark.getAttribute("data-thread") === active);
    }
  }, [active, props.articleId]);

  function show(threadId: string) {
    setActive(threadId);
    const mark = document.querySelector(`#${props.articleId} [data-thread="${threadId}"]`);
    mark?.scrollIntoView({ block: "center" });
  }

  const count = listing.threads.reduce((sum, thread) => sum + thread.comments.filter(({ body }) => body).length, 0);

  return (
    <section id="comments" aria-label="Comments" className="mt-8">
      <h2 className="mb-3 border-b border-line pb-2 text-lg font-semibold">Comments ({count})</h2>
      <Reactions
        pageId={listing.pageId}
        commentId={null}
        reactions={listing.pageReactions}
        mayReact={listing.mayComment}
        label="this page"
      />
      <p>
        <ToolButton onClick={() => refresh()}>Show new comments</ToolButton>
      </p>
      {mayStart && (
        <div aria-live="polite" className="my-2">
          {selected && "refused" in selected && <p>{selected.refused}</p>}
          {selected && !("refused" in selected) && !starting && (
            <ToolButton onClick={() => setStarting(selected)}>Comment on the selected text</ToolButton>
          )}
        </div>
      )}
      {starting && (
        <div className="my-2 rounded-lg border border-line p-4">
          <blockquote className="border-l-4 border-warning pl-3 text-sm text-muted">&quot;{starting.quote}&quot;</blockquote>
          <CommentEditor
            pageId={listing.pageId}
            label="Comment on the selected text"
            submit="Comment"
            onCancel={() => setStarting(undefined)}
            onSubmit={async (body, key) => {
              const result = await startInlineThreadAction({
                pageId: listing.pageId,
                body,
                key,
                on: {
                  type: "version",
                  anchor: {
                    number: listing.currentVersion!,
                    block: starting.block,
                    from: starting.from,
                    to: starting.to,
                  },
                },
              });
              const failure = failed(result);
              if (!failure) {
                setStarting(undefined);
                setSelected(undefined);
                if (result.status === "done") setActive(result.threadId);
                refresh();
              }
              return failure;
            }}
          />
        </div>
      )}
      <InlineThreads listing={listing} active={active} onShow={show} />
      {pageThreads.length > 0 && <h3 className="mt-4 text-sm font-semibold tracking-wide text-muted uppercase">On the page</h3>}
      {pageThreads.map((thread) => (
        <CommentThread key={thread.id} listing={listing} thread={thread} />
      ))}
      {listing.mayComment ? (
        <CommentEditor
          pageId={listing.pageId}
          label="New comment"
          submit="Add comment"
          people={listing.people}
          onSubmit={async (body, key) => {
            const failure = failed(await addPageCommentAction({ pageId: listing.pageId, body, key }));
            if (!failure) refresh();
            return failure;
          }}
        />
      ) : (
        <p>{props.mayEdit ? "You can't comment here." : "You can read comments here, but not add them."}</p>
      )}
    </section>
  );
}
