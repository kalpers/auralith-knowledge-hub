"use client";

import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { publishPageAction, saveDraftAction } from "@/app/spaces/[spaceId]/pages/actions";
import type { PageContent } from "@/modules/pages/content";
import { editorExtensions } from "@/modules/pages/editor-extensions";
import type { TreeNode } from "@/modules/pages/tree";

import { newRequestKey } from "./request-key";
import { flattenTree } from "./tree-options";

const SAVE_DELAY_MS = 1000;
type Status = "saved" | "changed" | "saving" | "conflict" | "failed";

const STATUS_TEXT: Record<Status, string> = {
  saved: "All changes saved.",
  changed: "Unsaved changes.",
  saving: "Saving...",
  conflict: "This page was changed elsewhere, so your latest changes are not saved.",
  failed: "Not saved. Check your connection, the title and the page's length.",
};

export function PageEditor(props: {
  pageId: string;
  spaceId: string;
  path: string;
  title: string;
  content: PageContent;
  version: number;
  tree: TreeNode[];
}) {
  const router = useRouter();
  const [title, setTitle] = useState(props.title);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<Status>("saved");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef({ title: props.title, version: props.version, edits: 0, savedEdits: 0 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const stopped = useRef(false);
  const publishKey = useRef("");
  const editorRef = useRef<Editor | null>(null);

  const saveNow = useCallback(async (): Promise<boolean> => {
    const state = latest.current;
    const editor = editorRef.current;
    if (stopped.current) return false;
    if (!editor || state.savedEdits === state.edits) return true;
    const edits = state.edits;
    setStatus("saving");
    const result = await saveDraftAction({
      pageId: props.pageId,
      title: state.title,
      content: JSON.stringify(editor.getJSON()),
      expectedVersion: state.version,
    }).catch(() => undefined);
    if (result?.status === "done" && result.version) {
      state.version = result.version;
      state.savedEdits = edits;
      setStatus(state.edits === edits ? "saved" : "changed");
      return true;
    }
    if (result?.status === "failed" && result.code === "conflict") {
      stopped.current = true;
      setStatus("conflict");
    } else {
      setStatus("failed");
    }
    return false;
  }, [props.pageId]);

  /** Saves run one after another, so each is based on the one before. */
  const save = useCallback(() => {
    clearTimeout(timer.current);
    queue.current = queue.current.then(saveNow, saveNow);
    return queue.current;
  }, [saveNow]);

  const changed = useCallback(() => {
    latest.current.edits += 1;
    if (!stopped.current) setStatus("changed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  }, [save]);

  const editor = useEditor({
    extensions: editorExtensions,
    content: props.content,
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: {
        "aria-label": "Page text",
        role: "textbox",
        "aria-multiline": "true",
        class: "min-h-60 border p-3",
      },
    },
    onUpdate: changed,
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (latest.current.edits !== latest.current.savedEdits) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      clearTimeout(timer.current);
    };
  }, []);

  async function publish() {
    setBusy(true);
    setMessage("");
    if (await save()) {
      publishKey.current ||= newRequestKey();
      const result = await publishPageAction({
        pageId: props.pageId,
        spaceId: props.spaceId,
        expectedVersion: latest.current.version,
        note,
        key: publishKey.current,
      }).catch(() => undefined);
      if (result) publishKey.current = "";
      if (result?.status === "done" && result.path) {
        router.push(result.path);
        return;
      }
      setMessage(result?.status === "failed" ? result.message : "Something went wrong.");
    }
    setBusy(false);
  }

  async function copyText() {
    const text = `${latest.current.title}\n\n${editorRef.current?.getText() ?? ""}`;
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Your text was copied.");
    } catch {
      setMessage("Copying isn't allowed here. Select the text and copy it yourself.");
    }
  }

  return (
    <div>
      <label className="block">
        Title
        <input
          value={title}
          maxLength={200}
          disabled={!editor}
          onChange={(event) => {
            setTitle(event.target.value);
            latest.current.title = event.target.value;
            changed();
          }}
          className="mt-1 block w-full border p-2"
        />
      </label>
      {editor && <Toolbar editor={editor} tree={props.tree} ownId={props.pageId} />}
      <EditorContent editor={editor} />
      <p role="status" className="my-2">
        {STATUS_TEXT[status]}
      </p>
      {status === "conflict" && (
        <p className="flex gap-2">
          <ToolButton onClick={() => void copyText()}>Copy my text</ToolButton>
          <ToolButton
            onClick={() => {
              latest.current.savedEdits = latest.current.edits;
              window.location.reload();
            }}
          >
            Reload
          </ToolButton>
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      <label className="block">
        What changed (optional)
        <input
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          className="mt-1 block w-full border p-2"
        />
      </label>
      <p className="my-3 flex gap-2">
        <ToolButton
          disabled={!editor || busy || status === "conflict"}
          onClick={() => void publish()}
        >
          Publish
        </ToolButton>
        <ToolButton
          disabled={!editor || busy}
          onClick={() => {
            void save().then((saved) => {
              if (saved) router.push(props.path);
            });
          }}
        >
          Close
        </ToolButton>
      </p>
    </div>
  );
}

function ToolButton({
  children,
  onClick,
  pressed,
  disabled,
}: {
  children: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      // Keeps the cursor in the text, so nothing typed straight after is lost.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`border px-2 py-1 disabled:opacity-50 ${pressed ? "bg-gray-200" : ""}`}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor, tree, ownId }: { editor: Editor; tree: TreeNode[]; ownId: string }) {
  const [address, setAddress] = useState("");
  const run = () => editor.chain().focus();
  const mark = (name: string, label: string, toggle: () => void) => (
    <ToolButton pressed={editor.isActive(name)} onClick={toggle}>
      {label}
    </ToolButton>
  );

  return (
    <div role="toolbar" aria-label="Formatting" className="my-2 flex flex-wrap gap-1">
      {mark("bold", "Bold", () => run().toggleBold().run())}
      {mark("italic", "Italic", () => run().toggleItalic().run())}
      {mark("underline", "Underline", () => run().toggleUnderline().run())}
      {mark("strike", "Strikethrough", () => run().toggleStrike().run())}
      {mark("code", "Code", () => run().toggleCode().run())}
      {([1, 2, 3, 4] as const).map((level) => (
        <ToolButton
          key={level}
          pressed={editor.isActive("heading", { level })}
          onClick={() => run().toggleHeading({ level }).run()}
        >
          {`Heading ${level}`}
        </ToolButton>
      ))}
      {mark("bulletList", "Bullet list", () => run().toggleBulletList().run())}
      {mark("orderedList", "Numbered list", () => run().toggleOrderedList().run())}
      {mark("blockquote", "Quote", () => run().toggleBlockquote().run())}
      <ToolButton onClick={() => run().setHorizontalRule().run()}>Divider</ToolButton>
      <ToolButton onClick={() => run().undo().run()} disabled={!editor.can().undo()}>
        Undo
      </ToolButton>
      <ToolButton onClick={() => run().redo().run()} disabled={!editor.can().redo()}>
        Redo
      </ToolButton>
      <input
        aria-label="Link address"
        placeholder="https://"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
        className="border p-1"
      />
      <ToolButton
        disabled={!/^(https?:\/\/|mailto:)\S+$/i.test(address.trim())}
        onClick={() => {
          run().setMark("link", { href: address.trim() }).run();
          setAddress("");
        }}
      >
        Link
      </ToolButton>
      <select
        aria-label="Link to page"
        value=""
        onChange={(event) => run().setMark("pageLink", { pageId: event.target.value }).run()}
        className="border p-1"
      >
        <option value="">Link to page...</option>
        {flattenTree(tree)
          .filter((page) => page.id !== ownId)
          .map((page) => (
            <option key={page.id} value={page.id}>
              {page.label}
            </option>
          ))}
      </select>
      <ToolButton
        disabled={!editor.isActive("link") && !editor.isActive("pageLink")}
        onClick={() =>
          run()
            .extendMarkRange(editor.isActive("link") ? "link" : "pageLink")
            .unsetMark("link")
            .unsetMark("pageLink")
            .run()
        }
      >
        Remove link
      </ToolButton>
    </div>
  );
}
