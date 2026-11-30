"use client";

import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ALIGNMENTS, COLORS } from "@/modules/pages/content-options";
import type { TreeNode } from "@/modules/pages/tree";

import { buttonClass, type ButtonKind } from "../fields";
import { flattenTree } from "../tree-options";
import { insertBlock } from "./commands";
import { loadEmoji, searchEmoji, type Emoji } from "./emoji";
import { insertItemsFor } from "./insert-items";
import { markdownToBlocks } from "./markdown";

export function ToolButton(props: {
  children: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  /** Looks like a form's button rather than a toolbar's. */
  kind?: ButtonKind;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.pressed}
      disabled={props.disabled}
      // Keeps the cursor in the text, so nothing typed straight after is lost.
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onClick}
      className={
        props.kind
          ? buttonClass(props.kind)
          : `inline-flex min-h-8 min-w-8 items-center justify-center rounded px-2 py-1 text-sm disabled:opacity-50 ${props.pressed ? "bg-accent-soft text-accent" : "hover:bg-hover"}`
      }
    >
      {props.children}
    </button>
  );
}

export function Choice(props: {
  label: string;
  value: string;
  options: readonly (readonly [value: string, label: string])[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
      className="rounded-md border border-control bg-canvas px-2 py-1"
    >
      {props.options.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

export const named = (values: readonly string[]) =>
  values.map((value) => [value, value[0].toUpperCase() + value.slice(1)] as const);

/** Not on phones, which have basic editing only (3.11). */
function Group({ label, large, children }: { label: string; large?: boolean; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={`${large ? "hidden sm:flex" : "flex"} flex-wrap items-center gap-0.5 border-r border-line pr-1 last:border-r-0`}>
      {children}
    </div>
  );
}

export function Toolbar({ editor, tree, ownId }: { editor: Editor; tree: TreeNode[]; ownId: string }) {
  const [address, setAddress] = useState("");
  const [dialog, setDialog] = useState<"emoji" | "markdown" | "keys">();
  const run = () => editor.chain().focus();
  const mark = (name: string, label: string, toggle: () => void) => (
    <ToolButton pressed={editor.isActive(name)} onClick={toggle}>
      {label}
    </ToolButton>
  );
  const colorOf = (name: string) =>
    editor.isActive(name) ? String(editor.getAttributes(name).color ?? "") : "";
  const setColor = (name: string, color: string) =>
    color ? run().setMark(name, { color }).run() : run().unsetMark(name).run();
  const level = ([1, 2, 3, 4] as const).find((item) => editor.isActive("heading", { level: item }));
  const alignment =
    ALIGNMENTS.find((textAlign) => editor.isActive({ textAlign })) ?? "left";

  useEffect(() => {
    const { dom } = editor.view;
    const open = (event: KeyboardEvent) => {
      if (event.key !== "/" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setDialog("keys");
    };
    dom.addEventListener("keydown", open);
    return () => dom.removeEventListener("keydown", open);
  }, [editor]);

  const items = insertItemsFor(editor);
  return (
    <div role="toolbar" aria-label="Formatting" className="sticky top-14 z-20 my-3 flex flex-wrap items-center gap-1 rounded-lg border border-line bg-raised p-1.5 shadow-sm">
      <Group label="Text style">
        <Choice
          label="Text style"
          value={String(level ?? 0)}
          options={[
            ["0", "Text"],
            ["1", "Heading 1"],
            ["2", "Heading 2"],
            ["3", "Heading 3"],
            ["4", "Heading 4"],
          ]}
          onChange={(value) => {
            const next = Number(value) as 0 | 1 | 2 | 3 | 4;
            if (next === 0) run().setParagraph().run();
            else run().setHeading({ level: next }).run();
          }}
        />
        {mark("bold", "Bold", () => run().toggleBold().run())}
        {mark("italic", "Italic", () => run().toggleItalic().run())}
        {mark("underline", "Underline", () => run().toggleUnderline().run())}
        {mark("strike", "Strikethrough", () => run().toggleStrike().run())}
        {mark("code", "Code", () => run().toggleCode().run())}
      </Group>
      <Group label="Color and alignment" large>
        <Choice
          label="Text color"
          value={colorOf("textColor")}
          options={[["", "No color"], ...named(COLORS)]}
          onChange={(color) => setColor("textColor", color)}
        />
        <Choice
          label="Highlight"
          value={colorOf("highlight")}
          options={[["", "No highlight"], ...named(COLORS)]}
          onChange={(color) => setColor("highlight", color)}
        />
        <Choice
          label="Alignment"
          value={alignment}
          options={named(ALIGNMENTS)}
          onChange={(value) => {
            const textAlign = value === "left" ? null : value;
            run()
              .updateAttributes("paragraph", { textAlign })
              .updateAttributes("heading", { textAlign })
              .run();
          }}
        />
      </Group>
      <Group label="Lists">
        {mark("bulletList", "Bullet list", () => run().toggleBulletList().run())}
        {mark("orderedList", "Numbered list", () => run().toggleOrderedList().run())}
        {mark("taskList", "Task list", () => run().toggleTaskList().run())}
      </Group>
      <Group label="Insert" large>
        <Choice
          label="Insert"
          value=""
          options={[["", "Insert..."], ...items.map(({ label }) => [label, label] as const)]}
          onChange={(value) => items.find(({ label }) => label === value)?.run(editor)}
        />
        <ToolButton onClick={() => setDialog("emoji")}>Emoji</ToolButton>
        <ToolButton onClick={() => setDialog("markdown")}>Markdown</ToolButton>
      </Group>
      <Group label="Links">
        <input
          autoComplete="off"
          aria-label="Link address"
          placeholder="https://"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          className="rounded-md border border-control bg-canvas px-2 py-1"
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
        <Choice
          label="Link to page"
          value=""
          options={[
            ["", "Link to page..."],
            ...flattenTree(tree)
              .filter((page) => page.id !== ownId)
              .map((page) => [page.id, page.label] as const),
          ]}
          onChange={(pageId) => run().setMark("pageLink", { pageId }).run()}
        />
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
      </Group>
      <Group label="History">
        <ToolButton onClick={() => run().undo().run()} disabled={!editor.can().undo()}>
          Undo
        </ToolButton>
        <ToolButton onClick={() => run().redo().run()} disabled={!editor.can().redo()}>
          Redo
        </ToolButton>
        <ToolButton onClick={() => setDialog("keys")}>Keyboard shortcuts</ToolButton>
      </Group>
      {dialog && (
        <Dialog
          title={{ emoji: "Emoji", markdown: "Insert Markdown", keys: "Keyboard shortcuts" }[dialog]}
          onClose={() => {
            setDialog(undefined);
            if (!editor.isDestroyed) editor.commands.focus();
          }}
        >
          {dialog === "emoji" ? (
              <EmojiPicker
                onChoose={(character) => {
                  setDialog(undefined);
                  run().insertContent(character).run();
                }}
              />
            ) : dialog === "markdown" ? (
              <MarkdownForm
                onInsert={(source) => {
                  setDialog(undefined);
                  for (const block of markdownToBlocks(source)) insertAfter(editor, block);
                }}
              />
            ) : (
              <Keys />
            )}
        </Dialog>
      )}
    </div>
  );
}

/** Adds blocks one after another, below where the cursor is. */
function insertAfter(editor: Editor, block: ReturnType<typeof markdownToBlocks>[number]): void {
  const { $from } = editor.state.selection;
  const empty = $from.depth === 1 && $from.parent.content.size === 0;
  if (empty || $from.depth === 0) {
    insertBlock(editor, block);
  } else {
    const after = $from.after(1);
    const { tr } = editor.state;
    tr.insert(after, editor.schema.nodeFromJSON(block));
    editor.view.dispatch(tr);
    editor.commands.setTextSelection(after + 1);
  }
}

function Dialog(props: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={props.title} onClose={props.onClose} className="mx-auto mt-[10vh] w-[calc(100%-2rem)] max-w-lg border border-line p-6 shadow-2xl">
      <h2 className="mb-2 text-lg font-semibold">{props.title}</h2>
      {props.children}
      <p className="mt-3">
        <button type="button" className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50" onClick={props.onClose}>
          Close
        </button>
      </p>
    </dialog>
  );
}

function EmojiPicker({ onChoose }: { onChoose: (character: string) => void }) {
  const [all, setAll] = useState<Emoji[]>([]);
  const [query, setQuery] = useState("");
  useEffect(() => {
    let left = false;
    void loadEmoji().then((emoji) => {
      if (!left) setAll(emoji);
    });
    return () => {
      left = true;
    };
  }, []);
  return (
    <>
      <input
        autoComplete="off"
        aria-label="Search emoji"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="rounded-md border border-control bg-canvas px-2 py-1"
      />
      <div className="mt-2 grid max-h-60 grid-cols-8 overflow-auto">
        {searchEmoji(all, query, 80).map(({ character, label }) => (
          <button key={character} type="button" aria-label={label} title={label} onClick={() => onChoose(character)} className="rounded p-1 text-xl hover:bg-hover">
            {character}
          </button>
        ))}
      </div>
    </>
  );
}

function MarkdownForm({ onInsert }: { onInsert: (source: string) => void }) {
  const [source, setSource] = useState("");
  return (
    <>
      <textarea
        autoComplete="off"
        aria-label="Markdown"
        rows={10}
        cols={50}
        maxLength={500_000}
        value={source}
        onChange={(event) => setSource(event.target.value)}
        className="max-w-full rounded-md border border-control p-2 font-mono"
      />
      <p>
        <button type="button" disabled={!source.trim()} className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50" onClick={() => onInsert(source)}>
          Insert text
        </button>
      </p>
    </>
  );
}

const KEYS = [
  ["Bold, italic, underline", "Ctrl+B, Ctrl+I, Ctrl+U"],
  ["Strikethrough, code", "Ctrl+Shift+S, Ctrl+E"],
  ["Text, heading 1 to 4", "Ctrl+Alt+0, Ctrl+Alt+1 to 4"],
  ["Numbered, bullet, task list", "Ctrl+Shift+7, 8, 9"],
  ["Quote, code block", "Ctrl+Shift+B, Ctrl+Alt+C"],
  ["Deeper or shallower in a list", "Tab, Shift+Tab"],
  ["Next or previous table cell", "Tab, Shift+Tab"],
  ["New line in a paragraph", "Shift+Enter"],
  ["Undo, redo your changes", "Ctrl+Z, Ctrl+Shift+Z"],
  ["Insert, mention, emoji", "/, @, :"],
  ["This list", "Ctrl+/"],
] as const;
const MARKDOWN = "# to ####, -, 1., [ ], >, ```, ---, **bold**, *italic*, ~~strike~~, `code`";

function Keys() {
  return (
    <>
      <p>On a Mac, use Cmd for Ctrl and Option for Alt.</p>
      <dl>
        {KEYS.map(([action, keys]) => (
          <div key={action} className="flex justify-between gap-6">
            <dt>{action}</dt>
            <dd>{keys}</dd>
          </div>
        ))}
      </dl>
      <p>As you type: {MARKDOWN}</p>
    </>
  );
}
