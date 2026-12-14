"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { buttonClass, inputClass } from "./fields";

type Skipped = { path: string; reason: string };
type Uploaded = { icons: number; skipped: Skipped[] };

const REASONS: Record<string, string> = {
  "not-svg": "isn't an SVG file that can be read",
  unsafe: "declares a document type or instructions, which aren't allowed",
  empty: "draws nothing that can be kept",
  "too-large": "is too large",
  "too-complex": "has too many parts",
  duplicate: "has the same name as another icon",
};

const MESSAGES: Record<string, string> = {
  conflict: "Another pack has this name. Choose another.",
  forbidden: "You can't upload icon packs.",
  too_large: "Send at most 25 MB at once.",
};

/** One ZIP of SVG files, or SVG files, uploaded as a pack (Phase 22 D5, D12). */
export function IconPackUpload() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [done, setDone] = useState<Uploaded>();

  async function upload(form: HTMLFormElement) {
    setBusy(true);
    setFailure(undefined);
    setDone(undefined);
    try {
      const response = await fetch("/api/drawing-icons", { method: "POST", body: new FormData(form) });
      const body = (await response.json().catch(() => null)) as (Uploaded & { error?: { code: string; message: string } }) | null;
      if (!response.ok || !body) {
        const code = body?.error?.code ?? "";
        setFailure(
          MESSAGES[code] ??
            (code === "validation_failed"
              ? (body?.error?.message ?? "Check the name and the note, of up to 100 and 500 characters.")
              : "Something went wrong. Try again."),
        );
        return;
      }
      setDone(body);
      form.reset();
      router.refresh();
    } catch {
      setFailure("The files couldn't be sent. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void upload(event.currentTarget);
      }}
    >
      <label className="block text-sm font-medium">
        Name
        <input name="name" required maxLength={100} autoComplete="off" className={`mt-1 text-base font-normal ${inputClass}`} />
      </label>
      <label className="block text-sm font-medium">
        Source and licence
        <textarea
          name="sourceNote"
          required
          maxLength={500}
          rows={2}
          autoComplete="off"
          className={`mt-1 text-base font-normal ${inputClass}`}
        />
        <span className="mt-1 block font-normal text-muted">Where the icons came from and on what terms, for other admins.</span>
      </label>
      <label className="block text-sm font-medium">
        One ZIP of SVG files, or SVG files
        <input
          name="files"
          type="file"
          multiple
          required
          accept=".zip,.svg,application/zip,image/svg+xml"
          className={`mt-1 text-base font-normal ${inputClass}`}
        />
        <span className="mt-1 block font-normal text-muted">
          Folders in the ZIP become categories. Other files in it are left out. Up to 3,000 icons and 25 MB. Each icon
          is cleaned: only shapes, colors and gradients are kept.
        </span>
      </label>
      <button type="submit" disabled={busy} className={`self-start ${buttonClass("primary")}`}>
        Upload pack
      </button>
      <div aria-live="polite">
        {busy && <p role="status">Reading the icons…</p>}
        {failure && <p role="alert">{failure}</p>}
        {done && (
          <div role="status">
            <p>Uploaded {done.icons === 1 ? "1 icon" : `${done.icons.toLocaleString("en")} icons`}.</p>
            {done.skipped.length > 0 && (
              <details>
                <summary>{done.skipped.length === 1 ? "1 file was left out" : `${done.skipped.length} files were left out`}</summary>
                <ul className="text-sm">
                  {done.skipped.map((file) => (
                    <li key={file.path}>
                      {file.path} {REASONS[file.reason] ?? "can't be used"}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
    </form>
  );
}
