"use client";

import type { Editor } from "@tiptap/core";
import { useEffect, useState, type ReactNode } from "react";

import { pageTitlesAction } from "@/app/spaces/[spaceId]/pages/actions";
import { quickFindAction } from "@/app/search/actions";
import {
  CHILD_DEPTHS,
  isLabelName,
  MACRO_NAMES,
  MAX_MACRO_LABELS,
  MAX_MACRO_LIMIT,
  TOC_LEVELS,
  type MacroType,
} from "@/modules/pages/content-options";

import { findNode, removeNode, setAttributes, type Found } from "./commands";
import { Choice, ToolButton } from "./toolbar";

const SCOPES = [
  ["space", "This space"],
  ["all", "All spaces"],
] as const;
const LIMITS = [5, 10, 20, 30, 50].filter((limit) => limit <= MAX_MACRO_LIMIT);

/** Settings of the macro the cursor is on (D4). They change the document for everyone. */
export function MacroControls({ editor }: { editor: Editor }) {
  const part = (type: MacroType, controls: (found: Found) => ReactNode) => {
    const found = findNode(editor, type);
    if (!found) return null;
    const label = MACRO_NAMES[type];
    return (
      <div key={type} role="group" aria-label={label} className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-sidebar p-1.5 text-sm">
        <span>{label}</span>
        {controls(found)}
        <ToolButton onClick={() => removeNode(editor, found)}>{`Remove ${label.toLowerCase()}`}</ToolButton>
      </div>
    );
  };
  const set = ({ position }: Found, values: Record<string, unknown>) =>
    setAttributes(editor, position, values);
  const scope = (found: Found) => (
    <Choice
      label="Where"
      value={String(found.node.attrs.scope)}
      options={SCOPES}
      onChange={(value) => set(found, { scope: value })}
    />
  );
  const limit = (found: Found) => {
    const value = Number(found.node.attrs.limit);
    const options = [...new Set([...LIMITS, value])].sort((a, b) => a - b);
    return (
      <Choice
        label="How many"
        value={String(value)}
        options={options.map((item) => [String(item), `Up to ${item}`] as const)}
        onChange={(chosen) => set(found, { limit: Number(chosen) })}
      />
    );
  };

  return (
    <>
      {part("tableOfContents", (found) => (
        <Choice
          label="Headings down to"
          value={String(found.node.attrs.maxLevel)}
          options={TOC_LEVELS.map((level) => [String(level), `Heading ${level}`] as const)}
          onChange={(value) => set(found, { maxLevel: Number(value) })}
        />
      ))}
      {part("childPages", (found) => (
        <Choice
          label="Levels"
          value={String(found.node.attrs.depth)}
          options={CHILD_DEPTHS.map((depth) => [String(depth), depth === 1 ? "1 level" : `${depth} levels`] as const)}
          onChange={(value) => set(found, { depth: Number(value) })}
        />
      ))}
      {part("includePage", (found) => (
        <IncludeChooser
          key={found.position}
          pageId={(found.node.attrs.pageId as string | null) ?? undefined}
          onChoose={(pageId) => set(found, { pageId })}
        />
      ))}
      {part("labelPages", (found) => (
        <>
          <LabelsField
            key={found.position}
            labels={found.node.attrs.labels as string[]}
            onChange={(labels) => set(found, { labels })}
          />
          {scope(found)}
          {limit(found)}
        </>
      ))}
      {part("recentPages", (found) => (
        <>
          {scope(found)}
          {limit(found)}
        </>
      ))}
      {part("fileList", () => <span>Lists this page&apos;s files.</span>)}
    </>
  );
}

/** Labels typed apart by spaces or commas. Only whole, valid labels reach the document. */
function LabelsField({ labels, onChange }: { labels: string[]; onChange: (labels: string[]) => void }) {
  const [text, setText] = useState(labels.join(" "));
  const parts = text
    .split(/[\s,]+/u)
    .filter(Boolean)
    .map((part) => part.normalize("NFKC").toLowerCase());
  const valid = parts.every(isLabelName) && new Set(parts).size <= MAX_MACRO_LABELS;
  return (
    <>
      <input
        autoComplete="off"
        aria-label="Labels"
        placeholder="Labels"
        value={text}
        maxLength={300}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          const names = [
            ...new Set(
              next
                .split(/[\s,]+/u)
                .filter(Boolean)
                .map((part) => part.normalize("NFKC").toLowerCase()),
            ),
          ];
          if (names.every(isLabelName) && names.length <= MAX_MACRO_LABELS) onChange(names);
        }}
        className="rounded-md border border-control bg-canvas px-2 py-1"
      />
      {!valid && (
        <span role="alert">{`Up to ${MAX_MACRO_LABELS} labels, each of letters, digits, "-" or "_".`}</span>
      )}
    </>
  );
}

type Choosable = { id: string; title: string; spaceName?: string };

/** Finds a page the editor can view, in any space (D7). */
function IncludeChooser({ pageId, onChoose }: { pageId?: string; onChoose: (pageId: string) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Choosable[]>();
  const [chosen, setChosen] = useState<string>();
  useEffect(() => {
    if (!pageId) return;
    let live = true;
    void pageTitlesAction([pageId]).then((result) => {
      if (!live) return;
      const page = result.status === "done" ? result.pages?.[0] : undefined;
      setChosen(page ? page.title : "a page you can't view");
    });
    return () => {
      live = false;
    };
  }, [pageId]);
  async function search() {
    const result = await quickFindAction(query).catch(() => undefined);
    setFound(result?.status === "done" ? (result.quick?.pages ?? []) : []);
  }
  return (
    <>
      <span role="status">{pageId ? `Shows ${chosen ?? "the chosen page"}` : "No page chosen"}</span>
      <input
        autoComplete="off"
        aria-label="Page to include"
        placeholder="Page title"
        value={query}
        maxLength={200}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void search();
          }
        }}
        className="rounded-md border border-control bg-canvas px-2 py-1"
      />
      <ToolButton disabled={!query.trim()} onClick={() => void search()}>
        Find page
      </ToolButton>
      {found?.map((page) => (
        <ToolButton
          key={page.id}
          onClick={() => {
            onChoose(page.id);
            setChosen(page.title);
            setFound(undefined);
            setQuery("");
          }}
        >
          {page.spaceName ? `${page.title} (${page.spaceName})` : page.title}
        </ToolButton>
      ))}
      {found?.length === 0 && <span role="status">No page found.</span>}
    </>
  );
}
