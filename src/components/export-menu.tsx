"use client";

import { useState } from "react";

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
    <details className="my-2">
      <summary className="cursor-pointer underline">Export</summary>
      <fieldset className="my-2 border p-3" disabled={busy}>
        <legend>Export the published version</legend>
        <label className="block">
          <input type="radio" name="tree" checked={!tree} onChange={() => setTree(false)} /> This page
        </label>
        {hasChildren && (
          <label className="block">
            <input type="radio" name="tree" checked={tree} onChange={() => setTree(true)} /> This page and the
            pages below it
          </label>
        )}
        <label className="mt-2 block">
          Format
          <select
            aria-label="Format"
            value={format}
            onChange={(event) => setFormat(event.target.value as "pdf" | "markdown")}
            className="mt-1 block border p-2"
          >
            <option value="pdf">PDF</option>
            <option value="markdown">Markdown</option>
          </select>
        </label>
        {format === "pdf" && (
          <label className="mt-2 block">
            Paper
            <select
              aria-label="Paper"
              value={paper}
              onChange={(event) => setPaper(event.target.value as "A4" | "LETTER")}
              className="mt-1 block border p-2"
            >
              <option value="A4">A4</option>
              <option value="LETTER">Letter</option>
            </select>
          </label>
        )}
        <p className="mt-2 text-sm">
          Only pages you can export are included, at most 500. Comments and history stay here.
          {format === "pdf" &&
            " PDFs show Latin, Greek and Cyrillic text. Other scripts show as empty boxes, so use Markdown for them. Diagrams show their source."}
        </p>
        <button type="button" onClick={() => void run()} className="mt-2 border px-3 py-1">
          {busy ? "Exporting…" : "Export"}
        </button>
        <p aria-live="polite" role="status">
          {message}
        </p>
      </fieldset>
    </details>
  );
}
