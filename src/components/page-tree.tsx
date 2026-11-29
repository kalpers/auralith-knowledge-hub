"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type DragEvent } from "react";

import { movePageAction } from "@/app/spaces/[spaceId]/pages/actions";
import type { TreeNode } from "@/modules/pages/tree";

import { newRequestKey } from "./request-key";

const TYPE = "application/x-scribehall-page";

/** The pages leading to a page, and the page itself. */
export function pathTo(nodes: TreeNode[], pageId: string): string[] {
  for (const node of nodes) {
    if (node.id === pageId) return [node.id];
    const below = pathTo(node.children, pageId);
    if (below.length > 0) return [node.id, ...below];
  }
  return [];
}

/**
 * Which branches start open (Phase 16, D7): the way to the current page, or on the space home the
 * top level.
 */
export function initiallyOpen(nodes: TreeNode[], currentPageId?: string): Set<string> {
  if (currentPageId) return new Set(pathTo(nodes, currentPageId));
  return new Set(nodes.filter((node) => node.children.length > 0).map((node) => node.id));
}

/**
 * The page tree, in the space sidebar. Dropping a page on a title puts it below that page, and
 * dropping it on the line above a title puts it before. The move page does the same with a keyboard.
 */
export function PageTree({
  nodes,
  spaceId,
  mayMove,
  currentPageId,
}: {
  nodes: TreeNode[];
  spaceId: string;
  mayMove: boolean;
  currentPageId?: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(() => initiallyOpen(nodes, currentPageId));
  const [shownFor, setShownFor] = useState(currentPageId);
  // Moving to another page of the space opens the way to it, keeping what was opened by hand.
  if (shownFor !== currentPageId) {
    setShownFor(currentPageId);
    if (currentPageId) setOpen((before) => new Set([...before, ...pathTo(nodes, currentPageId)]));
  }

  async function move(pageId: string, parentId: string | null, beforePageId: string | null) {
    const send = (confirmed: boolean) =>
      movePageAction({ pageId, parentId, beforePageId, confirmed, key: newRequestKey() });
    let result = await send(false);
    if (result.status === "done" && result.needsConfirmation) {
      if (!window.confirm(`${result.message} Move it anyway?`)) return;
      result = await send(true);
    }
    setMessage(result.status === "idle" ? "" : result.message);
    if (result.status === "done" && parentId) setOpen((before) => new Set([...before, parentId]));
    router.refresh();
  }

  const toggle = (id: string) =>
    setOpen((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const dropTarget = (parentId: string | null, beforePageId: string | null) =>
    mayMove
      ? {
          onDragOver: (event: DragEvent) => {
            if (event.dataTransfer.types.includes(TYPE)) event.preventDefault();
          },
          onDrop: (event: DragEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const pageId = event.dataTransfer.getData(TYPE);
            if (pageId && pageId !== parentId && pageId !== beforePageId) {
              void move(pageId, parentId, beforePageId);
            }
          },
        }
      : {};

  const list = (items: TreeNode[], parentId: string | null) => (
    <ul className={parentId ? "ml-3 border-l border-line pl-1" : ""}>
      {items.map((node) => {
        const current = node.id === currentPageId;
        const expanded = open.has(node.id);
        return (
          <li key={node.id} aria-label={node.title}>
            <div data-drop-before={node.title} className="h-0.5" {...dropTarget(parentId, node.id)} />
            <div
              draggable={mayMove}
              onDragStart={(event) => {
                event.dataTransfer.setData(TYPE, node.id);
                event.dataTransfer.effectAllowed = "move";
              }}
              {...dropTarget(node.id, null)}
              className={`group flex items-center gap-0.5 rounded-md pr-1 text-sm ${
                current ? "bg-accent-soft font-semibold text-accent" : "text-fg hover:bg-hover"
              }`}
            >
              {node.children.length > 0 ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} pages below ${node.title}`}
                  onClick={() => toggle(node.id)}
                  className="flex h-7 w-6 shrink-0 items-center justify-center rounded text-muted hover:text-fg"
                >
                  <ChevronRight aria-hidden size={14} className={`transition-transform ${expanded ? "rotate-90" : ""}`} />
                </button>
              ) : (
                <span aria-hidden className="flex h-7 w-6 shrink-0 items-center justify-center">
                  <span className="h-1 w-1 rounded-full bg-control" />
                </span>
              )}
              <Link
                href={`/spaces/${spaceId}/pages/${encodeURIComponent(node.slug)}`}
                draggable={false}
                aria-current={current ? "page" : undefined}
                className="min-w-0 flex-1 truncate py-1"
                title={node.title}
              >
                {node.title}
                {!node.published && <span className="font-normal text-muted"> (not published)</span>}
              </Link>
            </div>
            {/* Closed branches aren't drawn, so a large space sends little (Phase 16, D22). */}
            {node.children.length > 0 && expanded && list(node.children, node.id)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <nav aria-label="Pages">
      {nodes.length === 0 ? <p className="px-2 py-1 text-sm text-muted">No pages yet.</p> : list(nodes, null)}
      <div data-drop-end className="h-4" {...dropTarget(null, null)} />
      <p role="status" className="px-2 text-sm">
        {message}
      </p>
    </nav>
  );
}
