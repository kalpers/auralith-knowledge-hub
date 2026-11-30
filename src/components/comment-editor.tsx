"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useRef, useState } from "react";

import { Link, Mention, PageLink } from "@/modules/pages/editor-extensions";
import type { CommentBody } from "@/modules/comments/comment-content";

import { PeopleLabels } from "./editor/behavior";
import { PeopleNames } from "./editor/people-names";
import { Suggest, SuggestMenu, SuggestMenuState } from "./editor/suggest";
import { ToolButton } from "./editor/toolbar";
import { newRequestKey } from "./request-key";

/** What comments may hold (D1). The server checks it again. */
const commentExtensions = [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    horizontalRule: false,
    underline: false,
    link: false,
    trailingNode: false,
  }),
  Link,
  PageLink,
  Mention,
];

const EMPTY = { type: "doc", content: [{ type: "paragraph" }] };

/**
 * A small editor for one comment. Sending keeps its key until the server answers, so a repeat after
 * a lost answer doesn't post twice.
 */
export function CommentEditor(props: {
  pageId: string;
  label: string;
  submit: string;
  initial?: CommentBody;
  people?: Record<string, string>;
  onSubmit: (body: unknown, key: string) => Promise<string | undefined>;
  onCancel?: () => void;
}) {
  const [names] = useState(() => {
    const known = new PeopleNames(props.pageId);
    for (const [id, name] of Object.entries(props.people ?? {})) known.add(id, name);
    return known;
  });
  const [menu] = useState(() => new SuggestMenuState());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useRef("");
  const editor = useEditor({
    extensions: [
      ...commentExtensions,
      PeopleLabels.configure({ names }),
      Suggest.configure({ menu, names, pageId: props.pageId, for: "commenting" }),
    ],
    content: props.initial ?? EMPTY,
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { "aria-label": props.label, role: "textbox", "aria-multiline": "true" } },
    onUpdate: () => {
      key.current = "";
    },
  });

  async function send() {
    if (!editor || editor.isEmpty) return;
    setBusy(true);
    setMessage("");
    key.current ||= newRequestKey();
    const failure = await props.onSubmit(editor.getJSON(), key.current).catch(() => "Something went wrong.");
    setBusy(false);
    if (failure) {
      setMessage(failure);
      return;
    }
    key.current = "";
    // A reply box may have closed while the comment was sent, taking its editor with it.
    if (!editor.isDestroyed) editor.commands.setContent(EMPTY);
  }

  const [address, setAddress] = useState("");
  const linkable = /^(https?:\/\/|mailto:)\S+$/i.test(address.trim());

  return (
    <div className="comment-editor my-2">
      {editor && (
        <div role="toolbar" aria-label={`${props.label} formatting`} className="mb-1 flex flex-wrap items-center gap-0.5">
          <ToolButton pressed={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>
            Bold
          </ToolButton>
          <ToolButton pressed={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>
            Italic
          </ToolButton>
          <ToolButton pressed={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()}>
            Code
          </ToolButton>
          <ToolButton
            pressed={editor.isActive("bulletList")}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            Bullets
          </ToolButton>
          <ToolButton
            pressed={editor.isActive("orderedList")}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            Numbers
          </ToolButton>
          <input
            autoComplete="off"
            aria-label={`${props.label} link address`}
            placeholder="https://"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            className="rounded-md border border-control bg-canvas px-2 py-1"
          />
          <ToolButton
            disabled={!linkable}
            onClick={() => {
              editor.chain().focus().setMark("link", { href: address.trim() }).run();
              setAddress("");
            }}
          >
            Link
          </ToolButton>
        </div>
      )}
      <EditorContent editor={editor} />
      <SuggestMenu menu={menu} />
      {message && <p role="alert">{message}</p>}
      <p className="mt-1 flex gap-2">
        <ToolButton kind="primary" disabled={busy || !editor || editor.isEmpty} onClick={() => void send()}>
          {props.submit}
        </ToolButton>
        {props.onCancel && (
          <ToolButton kind="quiet" disabled={busy} onClick={props.onCancel}>
            Cancel
          </ToolButton>
        )}
      </p>
    </div>
  );
}
