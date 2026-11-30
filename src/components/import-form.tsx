"use client";

import { useState } from "react";

import { newRequestKey } from "./request-key";

type Previewed = {
  key: string;
  parentKey: string | null;
  title: string;
  problem?: "not-utf8" | "too-large" | "invalid";
  suggested?: string;
};
type Preview = { pages: Previewed[]; skipped: string[]; files: number };
type Failure = { message: string; keys?: string[] };

const PROBLEMS: Record<NonNullable<Previewed["problem"]>, string> = {
  "not-utf8": "isn't UTF-8 text",
  "too-large": "is larger than a page can hold",
  invalid: "can't be read as a page",
};

async function failureOf(response: Response): Promise<Failure> {
  const body = (await response.json().catch(() => null)) as { error?: Failure } | null;
  return { message: body?.error?.message ?? "Something went wrong. Try again.", keys: body?.error?.keys };
}

function depthOf(page: Previewed, pages: Map<string, Previewed>): number {
  let depth = 0;
  for (let at = page.parentKey; at; at = pages.get(at)?.parentKey ?? null) depth += 1;
  return depth;
}

/** Markdown files or a ZIP, previewed and then imported as new pages (14.2, D15, D18). */
export function ImportForm(props: { spaceId: string; parentId: string | null; maxFileMegabytes: number }) {
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [publish, setPublish] = useState(true);
  const [busy, setBusy] = useState<string>();
  const [failure, setFailure] = useState<Failure>();
  // One key for each preview, so sending it again doesn't import twice.
  const [requestKey, setRequestKey] = useState(newRequestKey);

  const form = () => {
    const data = new FormData();
    data.set("spaceId", props.spaceId);
    if (props.parentId) data.set("parentId", props.parentId);
    for (const file of files) data.append("files", file);
    return data;
  };

  async function check() {
    setBusy("Reading the files…");
    setFailure(undefined);
    setPreview(undefined);
    try {
      const response = await fetch("/api/imports/preview", { method: "POST", body: form() });
      if (!response.ok) return setFailure(await failureOf(response));
      const found = (await response.json()) as Preview;
      setPreview(found);
      setTitles(Object.fromEntries(found.pages.map((page) => [page.key, page.suggested ?? page.title])));
      setRequestKey(newRequestKey());
    } catch {
      setFailure({ message: "The files couldn't be sent. Try again." });
    } finally {
      setBusy(undefined);
    }
  }

  async function run() {
    setBusy("Importing…");
    setFailure(undefined);
    try {
      const data = form();
      data.set("options", JSON.stringify({ titles, publish, key: requestKey }));
      const response = await fetch("/api/imports", { method: "POST", body: data });
      if (!response.ok) return setFailure(await failureOf(response));
      const { path } = (await response.json()) as { path: string };
      window.location.assign(path);
    } catch {
      setFailure({ message: "The files couldn't be sent. Try again." });
    } finally {
      setBusy(undefined);
    }
  }

  const byKey = new Map(preview?.pages.map((page) => [page.key, page]));
  const blocked = preview?.pages.some((page) => page.problem) ?? false;

  return (
    <div className="my-4">
      <label className="block">
        Markdown files, or one ZIP
        <input
          type="file"
          multiple
          accept=".md,.markdown,.zip,text/markdown,application/zip"
          disabled={busy !== undefined}
          onChange={(event) => {
            setFiles([...(event.target.files ?? [])]);
            setPreview(undefined);
            setFailure(undefined);
          }}
          className="mt-1 block rounded-md border border-control bg-canvas px-3 py-2"
        />
      </label>
      <p className="mt-1 text-sm text-muted">
        In a ZIP, the pages in a folder go below the file with the folder&apos;s name, such as
        &quot;Guide.md&quot; and &quot;Guide/&quot;. Pictures and files that pages link to are added to
        those pages, up to {props.maxFileMegabytes} MB each. Addresses on the internet stay links.
        HTML is shown as text. At most 500 pages.
      </p>
      <button
        type="button"
        disabled={files.length === 0 || busy !== undefined}
        onClick={() => void check()}
        className="mt-3 inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50"
      >
        Preview
      </button>

      {preview && (
        <section className="my-4" aria-label="Preview">
          <h2 className="mb-2 text-lg font-semibold">
            {preview.pages.length === 1 ? "1 page" : `${preview.pages.length} pages`}
            {preview.files > 0 && `, ${preview.files === 1 ? "1 file" : `${preview.files} files`}`}
          </h2>
          <ul>
            {preview.pages.map((page) => (
              <li key={page.key} style={{ marginLeft: `${depthOf(page, byKey) * 1.5}rem` }} className="my-1">
                <label className="block">
                  <span className="text-sm">{page.key}</span>
                  <input
                    autoComplete="off"
                    value={titles[page.key] ?? ""}
                    maxLength={200}
                    aria-label={`Title for ${page.key}`}
                    onChange={(event) => setTitles({ ...titles, [page.key]: event.target.value })}
                    className="mt-1 block w-full rounded-md border border-control bg-canvas px-2 py-1"
                  />
                </label>
                {page.suggested && (
                  <p className="mt-1 text-sm text-muted">&quot;{page.title}&quot; can&apos;t be used here, so a new title is suggested.</p>
                )}
                {failure?.keys?.includes(page.key) && <p role="alert">Choose another title for this page.</p>}
                {page.problem && <p role="alert">This file {PROBLEMS[page.problem]}. Remove it to import the rest.</p>}
              </li>
            ))}
          </ul>
          {preview.skipped.length > 0 && (
            <details className="my-2">
              <summary>
                {preview.skipped.length === 1 ? "1 file isn't used" : `${preview.skipped.length} files aren't used`} by any
                page and won&apos;t be imported
              </summary>
              <ul className="text-sm">
                {preview.skipped.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </details>
          )}
          <label className="my-2 block">
            <input type="checkbox" checked={publish} onChange={(event) => setPublish(event.target.checked)} /> Publish
            the pages now. Otherwise they are drafts, seen only by people who can edit them.
          </label>
          <button
            type="button"
            disabled={blocked || busy !== undefined}
            onClick={() => void run()}
            className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
          >
            Import
          </button>
        </section>
      )}
      <div aria-live="polite">
        {busy && <p role="status">{busy}</p>}
        {failure && <p role="alert">{failure.message}</p>}
      </div>
    </div>
  );
}
