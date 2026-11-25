import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import type * as Y from "yjs";

import { copyFileToPageAction } from "@/app/spaces/[spaceId]/pages/actions";
import { previewOf } from "@/modules/files/file-rules";
import {
  fileKey,
  fileUrl,
  sizeText,
  type FileReference,
  type FileView,
  type ShownFile,
} from "@/modules/files/file-views";
import { MAX_MEDIA_WIDTH, MIN_MEDIA_WIDTH } from "@/modules/pages/content-options";

import type { FileInfos } from "./file-infos";

/** Opens the file chooser. */
export const CHOOSE_FILES = "scribehall-choose-files";

const referenceOf = (node: Node): FileReference => ({
  fileId: String(node.attrs.fileId),
  number: Number(node.attrs.number),
});

function element<K extends keyof HTMLElementTagNameMap>(name: K, text?: string) {
  const made = window.document.createElement(name);
  if (text !== undefined) made.textContent = text;
  return made;
}

/** Draws a file in the text. Only as text and addresses of this site, never as HTML. */
class MediaView implements NodeView {
  readonly dom = element("figure");
  private readonly body = element("div");
  private readonly caption = element("figcaption");
  private readonly handle = element("span");
  private readonly stop: () => void;
  private shown = "";

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly position: () => number | undefined,
    private readonly infos: FileInfos,
  ) {
    this.dom.dataset.media = "";
    this.dom.contentEditable = "false";
    this.handle.className = "media-resize";
    this.handle.setAttribute("aria-hidden", "true");
    this.handle.addEventListener("pointerdown", this.resize);
    this.dom.append(this.body, this.caption, this.handle);
    this.stop = infos.listen(() => this.draw());
    this.draw();
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.draw();
    return true;
  }

  private draw(): void {
    const { align, width, caption } = this.node.attrs;
    this.dom.dataset.align = String(align ?? "center");
    this.dom.style.width = width ? `${String(width)}%` : "";
    this.caption.textContent = String(caption ?? "");
    this.caption.hidden = !caption;
    const info = this.infos.get(referenceOf(this.node));
    const key = JSON.stringify([info, this.node.attrs.shown, this.node.attrs.alt]);
    // So a video isn't interrupted by changes elsewhere.
    if (key === this.shown) return;
    this.shown = key;
    this.body.replaceChildren(...this.content(info));
    const kind = typeof info === "object" && info.state === "ok" ? previewOf(info.kind) : "none";
    this.handle.hidden = kind !== "image" && kind !== "video";
  }

  private content(info: FileView | "missing" | undefined): HTMLElement[] {
    if (!info) return [element("p", "Loading...")];
    if (info === "missing") {
      return [element("p", "This file was deleted, or can't be used on this page.")];
    }
    if (info.state === "trashed") return [element("p", "This file is not available.")];
    const kind = previewOf(info.kind);
    const alt = String(this.node.attrs.alt ?? "");
    if (this.node.attrs.shown === "image" && kind === "image") {
      const image = element("img");
      image.src = fileUrl(info);
      image.alt = alt;
      image.draggable = false;
      if (info.width && info.height) {
        image.width = info.width;
        image.height = info.height;
      }
      const hint = element("p", "No alt text yet. Select the image to add it.");
      hint.className = "media-hint";
      return alt ? [image] : [image, hint];
    }
    if (this.node.attrs.shown === "video" && kind === "video") {
      const video = element("video");
      video.src = fileUrl(info);
      video.controls = true;
      video.preload = "metadata";
      return [video];
    }
    return [element("p", `${info.name} (${sizeText(info.size)})`)];
  }

  private readonly resize = (event: PointerEvent): void => {
    event.preventDefault();
    if (!this.view.editable) return;
    const room = this.dom.parentElement?.clientWidth ?? 0;
    if (room === 0) return;
    const start = event.clientX;
    const from = this.dom.offsetWidth;
    // Centered, it grows on both sides.
    const factor = this.node.attrs.align === "left" ? 1 : this.node.attrs.align === "right" ? -1 : 2;
    let width: number | undefined;
    const move = ({ clientX }: PointerEvent) => {
      const wanted = ((from + (clientX - start) * factor) / room) * 100;
      width = Math.round(Math.min(Math.max(wanted, MIN_MEDIA_WIDTH), MAX_MEDIA_WIDTH));
      this.dom.style.width = `${width}%`;
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const position = this.position();
      if (width === undefined || position === undefined || this.view.isDestroyed) return;
      this.view.dispatch(this.view.state.tr.setNodeAttribute(position, "width", width));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  stopEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    return target === this.handle || target?.tagName === "VIDEO";
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.stop();
  }
}

type Options = { infos: FileInfos; pageId: string };

/** Shows files, and gives this page its own copy of any pasted from another. */
export const MediaBlocks = Extension.create<Options>({
  name: "mediaBlocks",
  addProseMirrorPlugins() {
    const { editor } = this;
    const { infos, pageId } = this.options;
    return [
      new Plugin({
        key: new PluginKey("mediaBlocks"),
        props: {
          nodeViews: {
            media: (node, view, position) => new MediaView(node, view, position, infos),
          },
          transformPasted: (slice) => {
            const found = new Map<string, FileReference>();
            slice.content.descendants((node) => {
              if (node.type.name !== "media") return;
              const reference = referenceOf(node);
              found.set(fileKey(reference), reference);
            });
            if (found.size > 0) void adopt(editor, infos, pageId, [...found.values()]);
            return slice;
          },
        },
      }),
    ];
  },
});

async function adopt(
  editor: Editor,
  infos: FileInfos,
  pageId: string,
  references: FileReference[],
): Promise<void> {
  const unknown = references.filter((item) => typeof infos.get(item) !== "object");
  if (unknown.length === 0) return;
  await infos.load(unknown);
  let leftOut = 0;
  for (const reference of unknown) {
    if (infos.get(reference) !== "missing") continue;
    const result = await copyFileToPageAction({ pageId, ...reference }).catch(() => undefined);
    const copy = result?.status === "done" ? result.files?.[0] : undefined;
    if (copy) infos.add(copy);
    else leftOut += 1;
    if (editor.isDestroyed) return;
    replaceFile(editor, reference, copy);
  }
  if (leftOut > 0) infos.leftOut(leftOut);
}

/** Points every place showing one file at another, or removes them. */
function replaceFile(editor: Editor, from: FileReference, to: FileReference | undefined): void {
  const places: { position: number; size: number }[] = [];
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === "media" && fileKey(referenceOf(node)) === fileKey(from)) {
      places.push({ position, size: node.nodeSize });
    }
  });
  const { tr } = editor.state;
  for (const { position, size } of places.reverse()) {
    if (to) {
      tr.setNodeAttribute(position, "fileId", to.fileId);
      tr.setNodeAttribute(position, "number", to.number);
    } else {
      tr.delete(position, position + size);
    }
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}

/** A place in the text that stays the same place while others type. */
export function anchorAt(editor: Editor, position: number): () => number | undefined {
  const binding = () => {
    const state = ySyncPluginKey.getState(editor.state) as
      | { doc: Y.Doc; type: Y.XmlFragment; binding: { mapping: never } | null }
      | undefined;
    return state?.binding ? { ...state, mapping: state.binding.mapping } : undefined;
  };
  const start = binding();
  if (!start) return () => undefined;
  const anchor = absolutePositionToRelativePosition(position, start.type, start.mapping);
  return () => {
    if (editor.isDestroyed) return undefined;
    const now = binding();
    const found =
      now && relativePositionToAbsolutePosition(now.doc, now.type, anchor, now.mapping);
    return found ?? undefined;
  };
}

/** Puts an uploaded file at a place, or as near after it as a file may be. */
export function insertMedia(editor: Editor, at: number | undefined, file: ShownFile): void {
  const { doc, schema } = editor.state;
  const kind = previewOf(file.kind);
  const node = schema.nodes.media.create({
    fileId: file.fileId,
    number: file.number,
    shown: kind === "image" || kind === "video" ? kind : "file",
  });
  const place = doc.resolve(Math.min(at ?? doc.content.size, doc.content.size));
  const { tr } = editor.state;
  for (let depth = place.depth; depth >= 0; depth -= 1) {
    const parent = place.node(depth);
    const index = depth === place.depth ? place.index(depth) : place.indexAfter(depth);
    if (!parent.canReplaceWith(index, index, node.type)) continue;
    const child = depth < place.depth ? place.node(depth + 1) : undefined;
    const empty = child?.type.name === "paragraph" && child.content.size === 0;
    const start = depth === place.depth ? place.pos : place.after(depth + 1);
    if (empty && parent.canReplaceWith(index - 1, index, node.type)) {
      tr.replaceWith(place.before(depth + 1), place.after(depth + 1), node);
    } else {
      tr.insert(start, node);
    }
    // A block at the very end leaves nowhere to type after it.
    if (tr.doc.lastChild?.type.name === "media") {
      tr.insert(tr.doc.content.size, schema.nodes.paragraph.create());
    }
    editor.view.dispatch(tr);
    return;
  }
}

const PASTED_NAME = /^image\.(png|jpe?g|gif|webp|avif)$/i;

/** Whether a pasted file has only the name browsers give every pasted image. */
export const isUnnamed = (file: File) => PASTED_NAME.test(file.name);
