"use client";

import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type * as Y from "yjs";

import {
  discardDraftAction,
  previewDiscardAction,
  publishPageAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import {
  CONTENT_FIELD,
  MAX_TITLE,
  TITLE_FIELD,
  type LiveEditor,
} from "@/modules/collaboration/live-protocol";
import { editorExtensions } from "@/modules/pages/editor-extensions";
import type { TreeNode } from "@/modules/pages/tree";

import { useLiveDraft, type LiveState, type StopReason } from "./live-connection";
import { newRequestKey } from "./request-key";
import { PeopleLabels, TaskIds } from "./editor/behavior";
import { ContextBar } from "./editor/context-bar";
import { convertPastedHtml } from "./editor/paste";
import { PeopleNames } from "./editor/people-names";
import { Suggest, SuggestMenu, SuggestMenuState } from "./editor/suggest";
import { Toolbar, ToolButton } from "./editor/toolbar";

const STOPPED_TEXT: Record<StopReason, string> = {
  refused: "You can't edit this page now. Changes not yet received are only here.",
  replaced: "This draft was replaced. Changes not yet received are only here.",
  outdated: "This page needs a newer editor. Copy your text, then reload.",
  full: "This draft is too large to edit. Publish or discard it.",
  "signed-out": "You are signed out. Changes not yet received are only here.",
};

function statusText(live: LiveState): string {
  if (live.stopped) return STOPPED_TEXT[live.stopped];
  if (!live.ready) return "Connecting...";
  if (!live.connected) return "Reconnecting. Keep this tab open, so your changes aren't lost.";
  if (!live.received) return "Saving...";
  if (!live.stored) return "Not stored yet. Keep this tab open.";
  if (!live.valid) return "Something in this draft can't be published. It may be too long.";
  return "All changes saved.";
}

type Props = {
  pageId: string;
  spaceId: string;
  path: string;
  title: string;
  published: boolean;
  url: string;
  documentName: string;
  tree: TreeNode[];
  embedSites: string[];
};

export function PageEditor(props: Props) {
  const live = useLiveDraft(props);
  const router = useRouter();
  const editorRef = useRef<Editor | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"publish" | "discard">();
  const [losing, setLosing] = useState<{ id: string; name: string }[]>([]);
  const publishKey = useRef("");
  const others = live.others.filter(({ id }) => id !== live.you?.id);
  const document = live.provider?.document;
  const working = live.ready && live.connected && !live.stopped && !busy;
  // A full draft is stored and received, so it can still be published or discarded.
  const usable = working || (live.stopped === "full" && !busy);

  // After a change, publishing again is a new request, not a repeat of one whose answer was lost.
  useEffect(() => {
    const reset = () => {
      publishKey.current = "";
    };
    document?.on("update", reset);
    return () => document?.off("update", reset);
  }, [document]);

  // Leaving loses only what hasn't been received.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (live.ready && !live.received && live.stopped !== "full") event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [live.ready, live.received, live.stopped]);

  /** Runs one request at a time, once everything typed has been received. */
  async function withAll(work: () => Promise<string | undefined>, store = false) {
    setBusy(true);
    setMessage("");
    const received = live.stopped === "full" || (await live.sendAll(store));
    const failure = received
      ? await work().catch(() => "Something went wrong.")
      : "Not everything has been received yet. Try again.";
    if (failure) setMessage(failure);
    setBusy(false);
  }

  const publish = () =>
    withAll(async () => {
      setAsking(undefined);
      publishKey.current ||= newRequestKey();
      const result = await publishPageAction({
        pageId: props.pageId,
        spaceId: props.spaceId,
        note,
        key: publishKey.current,
      });
      publishKey.current = "";
      if (result.status !== "done") return result.status === "failed" ? result.message : undefined;
      router.push(result.path ?? props.path);
    });

  const askDiscard = () =>
    withAll(async () => {
      const result = await previewDiscardAction(props.pageId);
      if (result.status !== "done") return result.status === "failed" ? result.message : undefined;
      if (!result.people?.length) return "There is nothing to discard.";
      setLosing(result.people);
      setAsking("discard");
    });

  const discard = () =>
    withAll(async () => {
      setAsking(undefined);
      const result = await discardDraftAction({
        pageId: props.pageId,
        confirmedUserIds: losing.map(({ id }) => id),
      });
      if (result.status !== "done") return result.status === "failed" ? result.message : undefined;
      router.push(props.path);
    });

  async function copyText() {
    const title = document?.getText(TITLE_FIELD).toString() ?? "";
    try {
      await navigator.clipboard.writeText(`${title}\n\n${editorRef.current?.getText() ?? ""}`);
      setMessage("Your text was copied.");
    } catch {
      setMessage("Copying isn't allowed here. Select the text and copy it yourself.");
    }
  }

  return (
    <div>
      <Editors you={live.you} others={live.stopped ? [] : others} />
      {live.ready && document ? (
        <>
          <TitleInput text={document.getText(TITLE_FIELD)} disabled={Boolean(live.stopped)} />
          <TextEditor
            live={live}
            tree={props.tree}
            ownId={props.pageId}
            embedSites={props.embedSites}
            editorRef={editorRef}
            onImages={(count) =>
              setMessage(
                `${count === 1 ? "1 image was" : `${count} images were`} left out. Images can't be added yet.`,
              )
            }
          />
        </>
      ) : (
        <p>{props.title}</p>
      )}
      <p role="status" className="my-2">
        {statusText(live)}
      </p>
      {live.stopped && (
        <p className="flex gap-2">
          <ToolButton onClick={() => void copyText()}>Copy my text</ToolButton>
          <ToolButton onClick={() => window.location.reload()}>Reload</ToolButton>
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
          disabled={!usable}
          onClick={() => (others.length > 0 ? setAsking("publish") : void publish())}
        >
          Publish
        </ToolButton>
        {props.published && (
          <ToolButton disabled={!usable} onClick={() => void askDiscard()}>
            Discard draft
          </ToolButton>
        )}
        <ToolButton
          disabled={busy}
          onClick={() => {
            if (live.stopped || !live.ready) router.push(props.path);
            else
              void withAll(async () => {
                router.push(props.path);
                router.refresh();
                return undefined;
              }, true);
          }}
        >
          Close
        </ToolButton>
      </p>
      {asking === "publish" && (
        <Confirm
          text={`${names(others)} still editing. Their changes so far are published too.`}
          yes="Publish anyway"
          busy={busy}
          onYes={() => void publish()}
          onNo={() => setAsking(undefined)}
        />
      )}
      {asking === "discard" && (
        <Confirm
          text={`This discards unpublished changes by ${losing.map(({ name }) => name).join(", ")}. They can be recovered for 30 days.`}
          yes="Discard changes"
          busy={busy}
          onYes={() => void discard()}
          onNo={() => setAsking(undefined)}
        />
      )}
    </div>
  );
}

function names(people: LiveEditor[]): string {
  return `${people.map(({ name }) => name).join(", ")} ${people.length === 1 ? "is" : "are"}`;
}

function Confirm(props: {
  text: string;
  yes: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div role="group" aria-label="Confirm" className="my-3 border p-3">
      <p role="alert">{props.text}</p>
      <p className="mt-2 flex gap-2">
        <ToolButton disabled={props.busy} onClick={props.onYes}>
          {props.yes}
        </ToolButton>
        <ToolButton disabled={props.busy} onClick={props.onNo}>
          Cancel
        </ToolButton>
      </p>
    </div>
  );
}

/** Initials of everyone editing. The full name shows on hover and keyboard focus. */
function Editors({ you, others }: { you: LiveEditor | undefined; others: LiveEditor[] }) {
  const people = you ? [you, ...others] : others;
  return (
    <ul aria-label="Editing now" className="my-2 flex min-h-8 gap-2">
      {people.map((person) => (
        <li key={person.id} aria-label={person.name} className="live-editor" tabIndex={0}>
          <span aria-hidden className="live-editor-initials" style={{ background: person.color }}>
            {person.initials}
          </span>
          <span aria-hidden className="live-editor-name">
            {person.id === you?.id ? `${person.name} (you)` : person.name}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The shared title. Only the part that changed is sent, so two people's changes merge. */
function TitleInput({ text, disabled }: { text: Y.Text; disabled: boolean }) {
  const [value, setValue] = useState(() => text.toString());
  useEffect(() => {
    const read = () => setValue(text.toString());
    text.observe(read);
    return () => text.unobserve(read);
  }, [text]);

  function change(next: string) {
    const before = text.toString();
    let start = 0;
    while (start < before.length && start < next.length && before[start] === next[start]) start += 1;
    let end = 0;
    while (
      end < before.length - start &&
      end < next.length - start &&
      before[before.length - 1 - end] === next[next.length - 1 - end]
    ) {
      end += 1;
    }
    text.doc?.transact(() => {
      text.delete(start, before.length - start - end);
      text.insert(start, next.slice(start, next.length - end));
    });
  }

  return (
    <label className="block">
      Title
      <input
        value={value}
        maxLength={MAX_TITLE}
        disabled={disabled}
        onChange={(event) => change(event.target.value)}
        className="mt-1 block w-full border p-2"
      />
    </label>
  );
}

function renderCaret(user: Record<string, unknown>): HTMLElement {
  const { name, initials, color } = user as Partial<LiveEditor>;
  const caret = window.document.createElement("span");
  caret.className = "live-caret";
  caret.style.borderColor = color ?? "transparent";
  const label = window.document.createElement("span");
  label.className = "live-caret-label";
  label.style.background = color ?? "transparent";
  label.textContent = initials ?? "";
  label.dataset.name = name ?? "";
  caret.append(label);
  return caret;
}

/** Shown once the document has arrived, or the editor would add to an empty one. */
function TextEditor(props: {
  live: LiveState;
  tree: TreeNode[];
  ownId: string;
  embedSites: string[];
  editorRef: React.RefObject<Editor | null>;
  onImages: (count: number) => void;
}) {
  const { provider, stopped } = props.live;
  const [names] = useState(() => new PeopleNames(props.ownId));
  const [menu] = useState(() => new SuggestMenuState());
  const onImages = useRef(props.onImages);
  useEffect(() => {
    onImages.current = props.onImages;
  }, [props.onImages]);
  const imageFiles = (files: FileList | undefined) =>
    [...(files ?? [])].filter(({ type }) => type.startsWith("image/")).length;
  const editor = useEditor({
    extensions: [
      ...editorExtensions,
      Collaboration.configure({ document: provider!.document, field: CONTENT_FIELD }),
      CollaborationCaret.configure({ provider, user: {}, render: renderCaret }),
      PeopleLabels.configure({ names }),
      TaskIds,
      Suggest.configure({ menu, names, pageId: props.ownId }),
    ],
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: {
        "aria-label": "Page text",
        role: "textbox",
        "aria-multiline": "true",
        class: "page-content min-h-60 border p-3",
      },
      transformPastedHTML: (html) => {
        const converted = convertPastedHtml(html);
        if (converted.images > 0) onImages.current(converted.images);
        return converted.html;
      },
      handlePaste: (_, event) => {
        const images = imageFiles(event.clipboardData?.files);
        if (images === 0 || event.clipboardData?.getData("text/html")) return false;
        onImages.current(images);
        return !event.clipboardData?.getData("text/plain");
      },
      handleDrop: (_, event) => {
        const images = imageFiles(event.dataTransfer?.files);
        if (images > 0) onImages.current(images);
        return images > 0;
      },
    },
  });
  const { editorRef } = props;
  useEffect(() => {
    editorRef.current = editor;
  }, [editor, editorRef]);
  useEffect(() => {
    editor?.setEditable(!stopped, false);
  }, [editor, stopped]);

  return (
    <>
      {editor && !stopped && <Toolbar editor={editor} tree={props.tree} ownId={props.ownId} />}
      {editor && !stopped && (
        <ContextBar
          editor={editor}
          pageId={props.ownId}
          names={names}
          embedSites={props.embedSites}
        />
      )}
      <EditorContent editor={editor} />
      <SuggestMenu menu={menu} />
    </>
  );
}
