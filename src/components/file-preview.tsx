"use client";

import { useEffect, useRef, useState } from "react";

import { previewOf } from "@/modules/files/file-rules";
import { fileUrl, type ShownFile } from "@/modules/files/file-views";

import { PdfView } from "./pdf-view";

const TEXT_BYTES = 1024 * 1024;

/** Opens over the page. Nothing loads until then. */
export function FilePreview({ file }: { file: ShownFile }) {
  const [open, setOpen] = useState(false);
  if (previewOf(file.kind) === "none") return null;
  return (
    <>
      <button
        type="button"
        className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50"
        aria-label={`Preview ${file.name}, version ${file.number}`}
        onClick={() => setOpen(true)}
      >
        Preview
      </button>
      {open && <PreviewDialog file={file} onClose={() => setOpen(false)} />}
    </>
  );
}

function PreviewDialog({ file, onClose }: { file: ShownFile; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={`Preview of ${file.name}`}
      onClose={onClose}
      className="m-auto max-h-[90vh] w-[90vw] max-w-4xl overflow-auto border border-line p-4 shadow-2xl"
    >
      <p className="mb-2 flex gap-2">
        <strong className="grow break-all">{file.name}</strong>
        <button type="button" className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50" onClick={() => ref.current?.close()}>
          Close
        </button>
      </p>
      <PreviewContent file={file} />
    </dialog>
  );
}

function PreviewContent({ file }: { file: ShownFile }) {
  const url = fileUrl(file);
  switch (previewOf(file.kind)) {
    case "image":
      // eslint-disable-next-line @next/next/no-img-element -- authorized by the server each time
      return <img src={url} alt={file.name} className="mx-auto max-w-full" />;
    case "video":
      return <video src={url} controls preload="metadata" className="w-full" />;
    case "audio":
      return <audio src={url} controls preload="metadata" className="w-full" />;
    case "pdf":
      return <PdfView url={url} />;
    case "text":
      return <TextView url={url} size={file.size} />;
    case "none":
      return null;
  }
}

/** The beginning, always as plain text. */
function TextView({ url, size }: { url: string; size: number }) {
  const [text, setText] = useState<string>();
  useEffect(() => {
    const leaving = new AbortController();
    const load = async () => {
      if (size === 0) return "";
      const response = await fetch(url, {
        headers: { Range: `bytes=0-${TEXT_BYTES - 1}` },
        signal: leaving.signal,
      });
      if (!response.ok) throw new Error("Not loaded");
      return new TextDecoder().decode(await response.arrayBuffer());
    };
    load().then(setText, () => {
      if (!leaving.signal.aborted) setText("The file can't be shown.");
    });
    return () => leaving.abort();
  }, [url, size]);
  return (
    <>
      {size > TEXT_BYTES && <p>Only the first 1 MB is shown.</p>}
      <pre className="whitespace-pre-wrap break-words" tabIndex={0}>
        {text ?? "Loading..."}
      </pre>
    </>
  );
}
