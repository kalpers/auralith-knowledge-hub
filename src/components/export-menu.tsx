"use client";

import { Download } from "lucide-react";
import { useId, useRef, useState } from "react";

import { buttonClass, inputClass } from "./fields";

/** The name in a Content-Disposition header, as the server wrote it. */
function fileNameOf(header: string | null): string {
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(header ?? "");
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // The plain name follows.
    }
  }
  return /filename="([^"]*)"/.exec(header ?? "")?.[1] ?? "export";
}

/** Exports the page, or it and the pages below it, as PDF or Markdown (14.1, D24). */
export function ExportMenu({ pageId, hasChildren }: { pageId: string; hasChildren: boolean }) {
  const [tree, setTree] = useState(false);
  const [format, setFormat] = useState<"pdf" | "markdown">("pdf");
  const [paper, setPaper] = useState<"A4" | "LETTER">("A4");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  async function run() {
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(`/api/pages/${pageId}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tree, format, paper }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        setMessage(body?.error?.message ?? "The export failed. Try again.");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = fileNameOf(response.headers.get("content-disposition"));
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMessage("Exported.");
    } catch {
      setMessage("The export failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className={buttonClass("secondary")}
        aria-label="Export options"
        title="Export"
      >
        <Download aria-hidden size={16} />
        <span className="hidden sm:inline">Export</span>
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-md border border-line p-0 shadow-2xl">
        <form autoComplete="off" method="dialog" onSubmit={(event) => event.preventDefault()} className="p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            Export
          </h2>
          <fieldset className="mt-4 space-y-4" disabled={busy}>
            <legend className="sr-only">Export the published version</legend>
            <div className="space-y-1.5">
              <label className="flex items-center gap-2">
                <input type="radio" name="tree" checked={!tree} onChange={() => setTree(false)} /> This page
              </label>
              {hasChildren && (
                <label className="flex items-center gap-2">
                  <input type="radio" name="tree" checked={tree} onChange={() => setTree(true)} /> This page and the pages
                  below it
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="block text-sm font-medium">
                Format
                <select
                  aria-label="Format"
                  value={format}
                  onChange={(event) => setFormat(event.target.value as "pdf" | "markdown")}
                  className={`mt-1 ${inputClass}`}
                >
                  <option value="pdf">PDF</option>
                  <option value="markdown">Markdown</option>
                </select>
              </label>
              {format === "pdf" && (
                <label className="block text-sm font-medium">
                  Paper
                  <select
                    aria-label="Paper"
                    value={paper}
                    onChange={(event) => setPaper(event.target.value as "A4" | "LETTER")}
                    className={`mt-1 ${inputClass}`}
                  >
                    <option value="A4">A4</option>
                    <option value="LETTER">Letter</option>
                  </select>
                </label>
              )}
            </div>
            <p className="text-sm text-muted">
              The published version, with only pages you can export, at most 500. Comments and history stay here.
              {format === "pdf" &&
                " PDFs show Latin, Greek and Cyrillic text. Other scripts show as empty boxes, so use Markdown for them. Diagrams show their source."}
            </p>
            <p aria-live="polite" role="status" className="text-sm">
              {message}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => dialog.current?.close()} className={buttonClass("secondary")}>
                Close
              </button>
              <button type="button" onClick={() => void run()} className={buttonClass("primary")}>
                {busy ? "Exporting…" : "Export"}
              </button>
            </div>
          </fieldset>
        </form>
      </dialog>
    </>
  );
}
