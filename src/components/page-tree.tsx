"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type DragEvent } from "react";

import { movePageAction } from "@/app/spaces/[spaceId]/pages/actions";
import type { TreeNode } from "@/modules/pages/tree";

import { newRequestKey } from "./request-key";

const TYPE = "application/x-scribehall-page";

/**
 * The page tree. Dropping a page on a title puts it below that page, and dropping it on the line
 * above a title puts it before. The move page does the same with a keyboard.
 */
export function PageTree({
  nodes,
  spaceId,
  mayMove,
}: {
  nodes: TreeNode[];
  spaceId: string;
  mayMove: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");

  async function move(pageId: string, parentId: string | null, beforePageId: string | null) {
    const send = (confirmed: boolean) =>
      movePageAction({ pageId, parentId, beforePageId, confirmed, key: newRequestKey() });
    let result = await send(false);
    if (result.status === "done" && result.needsConfirmation) {
      if (!window.confirm(`${result.message} Move it anyway?`)) return;
      result = await send(true);
    }
    setMessage(result.status === "idle" ? "" : result.message);
    router.refresh();
  }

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
    <ul className={parentId ? "ml-4" : ""}>
      {items.map((node) => (
        <li key={node.id} aria-label={node.title}>
          <div
            data-drop-before={node.title}
            className="h-2"
            {...dropTarget(parentId, node.id)}
          />
          <div
            draggable={mayMove}
            onDragStart={(event) => {
              event.dataTransfer.setData(TYPE, node.id);
              event.dataTransfer.effectAllowed = "move";
            }}
            {...dropTarget(node.id, null)}
          >
            <Link
              href={`/spaces/${spaceId}/pages/${encodeURIComponent(node.slug)}`}
              draggable={false}
              className="underline"
            >
              {node.title}
            </Link>
            {!node.published && " (not published)"}
          </div>
          {node.children.length > 0 && list(node.children, node.id)}
        </li>
      ))}
    </ul>
  );

  return (
    <nav aria-label="Pages">
      {list(nodes, null)}
      <div data-drop-end className="h-4" {...dropTarget(null, null)} />
      <p role="status">{message}</p>
    </nav>
  );
}
