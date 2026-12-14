"use client";

import type { AnyExtension, Editor } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { Canvas } from "@/modules/pages/editor-extensions";

import { CanvasPicture } from "../canvas-picture";
import { useUploadedIcons } from "../canvas/drawing-icon-store";
import { canvasOf, uploadedIconsOf } from "../canvas/canvas-model";
import { ToolButton } from "./toolbar";

/** Asks the editor's host to open a drawing, by its name. */
export const OPEN_CANVAS = "auralith:open-canvas";

// React Flow is loaded only when someone opens a drawing (D16).
const CanvasEditor = dynamic(() => import("../canvas/canvas-editor").then((module) => module.CanvasEditor), {
  ssr: false,
  loading: () => (
    <p role="status" className="fixed inset-x-0 top-4 z-50 mx-auto w-fit rounded-md bg-raised px-3 py-2 shadow">
      Opening the drawing...
    </p>
  ),
});

/** A drawing in the editor: its picture, and a button that opens it. Phones only read it (D6). */
function CanvasView({ node, editor, selected }: ReactNodeViewProps) {
  const canvas = canvasOf(node);
  const count = canvas.content?.filter(({ type }) => type === "canvasShape").length ?? 0;
  const icons = useUploadedIcons(uploadedIconsOf(canvas));
  return (
    <NodeViewWrapper className="canvas-block" data-selected={selected || undefined} data-drag-handle="">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted" contentEditable={false}>
        <span>{canvas.attrs.layout === "mindmap" ? "Mind map" : "Drawing"}</span>
        <span>{count === 1 ? "1 shape" : `${count} shapes`}</span>
        {editor.isEditable && (
          <span className="max-sm:hidden">
            <ToolButton
              kind="secondary"
              onClick={() => editor.view.dom.dispatchEvent(new CustomEvent(OPEN_CANVAS, { detail: canvas.attrs.id }))}
            >
              Edit drawing
            </ToolButton>
          </span>
        )}
      </div>
      <CanvasPicture canvas={canvas} icons={icons} prefix="ed-" />
    </NodeViewWrapper>
  );
}

/** The editor's extensions, with drawings shown by their own view. The schema is the same. */
export function withCanvasView(extensions: readonly AnyExtension[]): AnyExtension[] {
  const shown = Canvas.extend({ addNodeView: () => ReactNodeViewRenderer(CanvasView) });
  return extensions.map((extension) => (extension.name === "canvas" ? shown : extension));
}

/** Opens the drawing editor when asked, over the page. */
export function CanvasHost({ editor, pages }: { editor: Editor | null; pages: { id: string; label: string }[] }) {
  const [open, setOpen] = useState<string>();
  useEffect(() => {
    if (!editor) return;
    const { dom } = editor.view;
    const show = (event: Event) => setOpen(String((event as CustomEvent<string>).detail));
    dom.addEventListener(OPEN_CANVAS, show);
    return () => dom.removeEventListener(OPEN_CANVAS, show);
  }, [editor]);
  if (!editor || !open) return null;
  return <CanvasEditor editor={editor} canvasId={open} pages={pages} onClose={() => setOpen(undefined)} />;
}
