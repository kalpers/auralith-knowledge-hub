"use client";

import { Extension } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorContent, useEditor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { updateTemplateAction } from "@/app/templates/actions";
import type { PageContent } from "@/modules/pages/content";
import { editorExtensions } from "@/modules/pages/editor-extensions";
import { MAX_TEMPLATE_DESCRIPTION, MAX_TEMPLATE_NAME } from "@/modules/templates/template-rules";

import { TaskIds } from "./editor/behavior";
import { CanvasHost, withCanvasView } from "./editor/canvas-view";
import { ContextBar } from "./editor/context-bar";
import { Suggest, SuggestMenu, SuggestMenuState } from "./editor/suggest";
import { Toolbar, ToolButton } from "./editor/toolbar";

/** Undo for one person's editor. Pages use live editing's own (D17). */
const TemplateHistory = Extension.create({
  name: "templateHistory",
  addProseMirrorPlugins: () => [history()],
  addCommands: () => ({
    undo:
      () =>
      ({ state, dispatch }) =>
        undo(state, dispatch),
    redo:
      () =>
      ({ state, dispatch }) =>
        redo(state, dispatch),
  }),
  addKeyboardShortcuts() {
    return {
      "Mod-z": () => this.editor.commands.undo(),
      "Shift-Mod-z": () => this.editor.commands.redo(),
      "Mod-y": () => this.editor.commands.redo(),
    };
  },
});

type Props = {
  templateId: string;
  name: string;
  description: string;
  content: PageContent;
  version: number;
  embedSites: string[];
  listPath: string;
};

/**
 * A template's editor: the page editor's tools without live editing, files or people. One person
 * saves at a time. A save made from an older copy is refused (D17).
 */
export function TemplateEditor(props: Props) {
  const router = useRouter();
  const [name, setName] = useState(props.name);
  const [description, setDescription] = useState(props.description);
  const [version, setVersion] = useState(props.version);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [menu] = useState(() => new SuggestMenuState());
  const editor = useEditor({
    extensions: [...withCanvasView(editorExtensions), TemplateHistory, TaskIds, Suggest.configure({ menu })],
    content: props.content,
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    onUpdate: () => setChanged(true),
    editorProps: {
      attributes: {
        "aria-label": "Template text",
        role: "textbox",
        "aria-multiline": "true",
        class: "page-content min-h-60 border p-3",
      },
    },
  });

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (changed) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  async function save() {
    if (!editor) return;
    setBusy(true);
    setMessage("");
    const result = await updateTemplateAction({
      templateId: props.templateId,
      version,
      name,
      description,
      content: JSON.stringify(editor.getJSON()),
    }).catch(() => undefined);
    setBusy(false);
    if (result?.status === "done") {
      setVersion(result.version ?? version + 1);
      setChanged(false);
      setMessage(result.message);
      router.refresh();
    } else {
      setMessage(result?.status === "failed" ? result.message : "Something went wrong.");
    }
  }

  return (
    <div>
      <label className="block w-full max-w-md text-sm font-medium">
        Template name
        <input
          autoComplete="off"
          value={name}
          maxLength={MAX_TEMPLATE_NAME}
          onChange={(event) => {
            setName(event.target.value);
            setChanged(true);
          }}
          className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
        />
      </label>
      <label className="mt-2 block w-full max-w-sm">
        Description
        <input
          autoComplete="off"
          value={description}
          maxLength={MAX_TEMPLATE_DESCRIPTION}
          onChange={(event) => {
            setDescription(event.target.value);
            setChanged(true);
          }}
          className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
        />
      </label>
      {editor && <Toolbar editor={editor} tree={[]} ownId="" />}
      {editor && <ContextBar editor={editor} embedSites={props.embedSites} />}
      <EditorContent editor={editor} />
      <SuggestMenu menu={menu} />
      {/* A template belongs to no space, so its shapes link to no pages. */}
      <CanvasHost editor={editor} pages={[]} />
      <p className="my-2">
        Templates can&apos;t hold files or images. Add them to a page after making it.
      </p>
      {message && <p role="alert">{message}</p>}
      <p className="my-3 flex gap-2">
        <ToolButton disabled={busy || !editor} onClick={() => void save()}>
          Save template
        </ToolButton>
        <ToolButton disabled={busy} onClick={() => router.push(props.listPath)}>
          Close
        </ToolButton>
      </p>
    </div>
  );
}
