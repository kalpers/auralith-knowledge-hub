"use client";

import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { readableTextOn } from "@/infrastructure/color/contrast";
import { editorExtensions } from "@/modules/pages/editor-extensions";
import type { TreeNode } from "@/modules/pages/tree";

import { useLiveDraft, type LiveState, type StopReason } from "./live-connection";
import { buttonClass } from "./fields";
import { flattenTree } from "./tree-options";
import { CanvasHost, withCanvasView } from "./editor/canvas-view";
import { newRequestKey } from "./request-key";
import { sendFile } from "./upload-request";
import { PeopleLabels, TaskIds } from "./editor/behavior";
import type { EditorCommentsHandle } from "./editor/comments";
import { ContextBar } from "./editor/context-bar";
import { FileInfos } from "./editor/file-infos";
import { anchorAt, CHOOSE_FILES, insertMedia, isUnnamed, MediaBlocks } from "./editor/media";
import { convertPastedHtml, isOnlyImages } from "./editor/paste";
import { PeopleNames } from "./editor/people-names";
import { Suggest, SuggestMenu, SuggestMenuState } from "./editor/suggest";
import { Toolbar, ToolButton } from "./editor/toolbar";

// Loaded apart, so the editor needn't wait for it.
const EditorComments = dynamic(() => import("./editor/comments").then((module) => module.EditorComments), {
  ssr: false,
});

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
  maxFileMegabytes: number;
};

export function PageEditor(props: Props) {
  const live = useLiveDraft(props);
  const router = useRouter();
  const editorRef = useRef<Editor | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const commentsRef = useRef<EditorCommentsHandle>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"publish" | "discard">();
  const [losing, setLosing] = useState<{ id: string; name: string }[]>([]);
  const [uploads, setUploads] = useState(0);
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
      if (uploads > 0) event.preventDefault();
      if (live.ready && !live.received && live.stopped !== "full") event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [live.ready, live.received, live.stopped, uploads]);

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

  const publish = async () => {
    // Readers' new threads are marked first, so the version keeps them (C1).
    if (working) await commentsRef.current?.markPending().catch(() => undefined);
    await publishNow();
  };

  const publishNow = () =>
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
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-sidebar px-3 py-2">
        <Editors you={live.you} others={live.stopped ? [] : others} />
        <p role="status" className="text-sm text-muted">
          {statusText(live)}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="block">
            <span className="sr-only">What changed (optional)</span>
            <input
              autoComplete="off"
              value={note}
              maxLength={500}
              placeholder="What changed? (optional)"
              onChange={(event) => setNote(event.target.value)}
              className="h-9 w-56 rounded-md border border-control bg-canvas px-3 text-sm"
            />
          </label>
          <button
            type="button"
            disabled={!usable}
            onClick={() => (others.length > 0 ? setAsking("publish") : void publish())}
            className={buttonClass("primary")}
          >
            Publish
          </button>
          {props.published && (
            <button type="button" disabled={!usable} onClick={() => void askDiscard()} className={buttonClass("secondary")}>
              Discard draft
            </button>
          )}
          <button
            type="button"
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
            className={buttonClass("quiet")}
          >
            Close
          </button>
        </div>
      </div>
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
      {live.stopped && (
        <p className="my-2 flex gap-2">
          <ToolButton onClick={() => void copyText()}>Copy my text</ToolButton>
          <ToolButton onClick={() => window.location.reload()}>Reload</ToolButton>
        </p>
      )}
      {message && (
        <p role="alert" className="my-2 rounded-md border-l-4 border-warning bg-warning-soft px-3 py-2 text-sm">
          {message}
        </p>
      )}
      {live.ready && document ? (
        <>
          <TitleInput text={document.getText(TITLE_FIELD)} disabled={Boolean(live.stopped)} />
          <TextEditor
            live={live}
            tree={props.tree}
            ownId={props.pageId}
            embedSites={props.embedSites}
            maxFileMegabytes={props.maxFileMegabytes}
            editorRef={editorRef}
            onEditor={setEditor}
            onMessage={setMessage}
            onUploads={setUploads}
          />
        </>
      ) : (
        <p className="text-2xl font-bold">{props.title}</p>
      )}
      <EditorComments pageId={props.pageId} editor={editor} usable={working} handle={commentsRef} />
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
    <div role="group" aria-label="Confirm" className="my-3 rounded-lg border-l-4 border-warning bg-warning-soft p-4">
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
    <ul aria-label="Editing now" className="flex min-h-8 items-center gap-1.5">
      {people.map((person) => (
        <li key={person.id} aria-label={person.name} className="live-editor" tabIndex={0}>
          <span aria-hidden className="live-editor-initials" style={{ background: person.color, color: readableTextOn(person.color) }}>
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
      <span className="sr-only">Title</span>
      <input
        autoComplete="off"
        value={value}
        maxLength={MAX_TITLE}
        disabled={disabled}
        placeholder="Title"
        onChange={(event) => change(event.target.value)}
        className="block w-full rounded-md border border-transparent bg-transparent px-1 py-1 text-3xl font-bold tracking-tight hover:border-line focus:border-control"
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
  label.style.color = readableTextOn(color ?? "");
  label.textContent = initials ?? "";
  label.dataset.name = name ?? "";
  caret.append(label);
  return caret;
}

type FileToAdd = { file: File; unnamed: boolean };
type Upload = { id: string; name: string; percent: number };

/** Sends files one after another. Each appears in the text, for everyone, once it has arrived. */
function useUploads(
  editor: Editor | null,
  infos: FileInfos,
  props: {
    ownId: string;
    maxFileMegabytes: number;
    onMessage: (message: string) => void;
    onUploads: (count: number) => void;
  },
) {
  const { ownId, maxFileMegabytes, onMessage, onUploads } = props;
  const [uploads, setUploads] = useState<Upload[]>([]);
  const leaving = useRef<AbortController>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => onUploads(uploads.length), [onUploads, uploads.length]);

  const add = useCallback(
    (files: FileToAdd[], position?: number) => {
      if (!editor?.isEditable || files.length === 0) return;
      const place = anchorAt(editor, position ?? editor.state.selection.to);
      for (const { file, unnamed } of files) {
        const id = newRequestKey();
        const { signal } = leaving.current!;
        setUploads((before) => [...before, { id, name: file.name, percent: 0 }]);
        queue.current = queue.current.then(async () => {
          try {
            if (signal.aborted) return;
            const sent = await sendFile({
              pageId: ownId,
              file,
              unnamed,
              place: "editor",
              maxMegabytes: maxFileMegabytes,
              signal,
              onProgress: (percent) =>
                setUploads((before) =>
                  before.map((upload) => (upload.id === id ? { ...upload, percent } : upload)),
                ),
            });
            if (signal.aborted || editor.isDestroyed) return;
            infos.add(sent);
            if (editor.isEditable) insertMedia(editor, place(), sent);
          } catch (error) {
            if (!signal.aborted) {
              onMessage(`${file.name}: ${error instanceof Error ? error.message : "Not sent."}`);
            }
          } finally {
            setUploads((before) => before.filter((upload) => upload.id !== id));
          }
        });
      }
    },
    [editor, infos, ownId, maxFileMegabytes, onMessage],
  );
  return { uploads, add };
}

/** Shown once the document has arrived, or the editor would add to an empty one. */
function TextEditor(props: {
  live: LiveState;
  tree: TreeNode[];
  ownId: string;
  embedSites: string[];
  maxFileMegabytes: number;
  editorRef: React.RefObject<Editor | null>;
  onEditor: (editor: Editor | null) => void;
  onMessage: (message: string) => void;
  onUploads: (count: number) => void;
}) {
  const { provider, stopped } = props.live;
  const [names] = useState(() => new PeopleNames(props.ownId));
  const [menu] = useState(() => new SuggestMenuState());
  const [infos] = useState(() => new FileInfos(props.ownId));
  const onMessage = useRef(props.onMessage);
  useEffect(() => {
    onMessage.current = props.onMessage;
  }, [props.onMessage]);
  useEffect(
    () =>
      infos.listenLeftOut((count) =>
        onMessage.current(
          count === 1
            ? "1 file was left out, because it can't be used here."
            : `${count} files were left out, because they can't be used here.`,
        ),
      ),
    [infos],
  );
  // Images found in pasted HTML, until it is known whether the paste also brings files.
  const pasted = useRef<{ images: number; files: File[] }>({ images: 0, files: [] });
  const addFilesRef = useRef<(files: FileToAdd[], position?: number) => void>(() => {});
  const finishPaste = () => {
    const { images, files } = pasted.current;
    pasted.current = { images: 0, files: [] };
    if (images > 0) {
      onMessage.current(
        `${images === 1 ? "1 image was" : `${images} images were`} left out. Add images from other sites as files.`,
      );
    }
    // After the text they came with.
    if (files.length > 0) {
      setTimeout(() => addFilesRef.current(files.map((file) => ({ file, unnamed: true }))));
    }
  };
  const editor = useEditor({
    extensions: [
      ...withCanvasView(editorExtensions),
      Collaboration.configure({ document: provider!.document, field: CONTENT_FIELD }),
      CollaborationCaret.configure({ provider, user: {}, render: renderCaret }),
      PeopleLabels.configure({ names }),
      TaskIds,
      MediaBlocks.configure({ infos, pageId: props.ownId }),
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
        pasted.current = converted;
        return converted.html;
      },
      handlePaste: (_, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        const html = event.clipboardData?.getData("text/html") ?? "";
        // Programs send a picture of copied text along with it. The text is wanted.
        if (files.length === 0 || (html && !isOnlyImages(html))) {
          finishPaste();
          return false;
        }
        pasted.current = { images: 0, files: [] };
        addFilesRef.current(files.map((file) => ({ file, unnamed: isUnnamed(file) })));
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = moved ? [] : [...(event.dataTransfer?.files ?? [])];
        if (files.length === 0) {
          finishPaste();
          return false;
        }
        pasted.current = { images: 0, files: [] };
        const place = view.posAtCoords({ left: event.clientX, top: event.clientY });
        addFilesRef.current(files.map((file) => ({ file, unnamed: false })), place?.pos);
        return true;
      },
    },
  });
  const { uploads, add } = useUploads(editor, infos, props);
  // Pages a drawn shape may link to (Phase 21 D10).
  const { tree, ownId } = props;
  const pages = useMemo(
    () => flattenTree(tree).filter((page) => page.id !== ownId).map(({ id, label }) => ({ id, label })),
    [tree, ownId],
  );
  const chooser = useRef<HTMLInputElement>(null);
  useEffect(() => {
    addFilesRef.current = add;
  }, [add]);
  useEffect(() => {
    if (!editor) return;
    const { dom } = editor.view;
    const choose = () => chooser.current?.click();
    dom.addEventListener(CHOOSE_FILES, choose);
    return () => dom.removeEventListener(CHOOSE_FILES, choose);
  }, [editor]);
  const { editorRef, onEditor } = props;
  useEffect(() => {
    editorRef.current = editor;
    onEditor(editor);
  }, [editor, editorRef, onEditor]);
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
          infos={infos}
          embedSites={props.embedSites}
        />
      )}
      <EditorContent editor={editor} className="min-h-[50vh] px-1 py-2" />
      <input
        ref={chooser}
        type="file"
        multiple
        hidden
        aria-label="Files to insert"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          add(files.map((file) => ({ file, unnamed: false })));
        }}
      />
      {uploads.length > 0 && (
        <ul aria-label="Uploads">
          {uploads.map(({ id, name, percent }) => (
            <li key={id} role="status">{`Sending ${name}, ${percent}%`}</li>
          ))}
        </ul>
      )}
      <SuggestMenu menu={menu} />
      <CanvasHost editor={editor} pages={pages} />
    </>
  );
}
