"use client";

import type { Editor } from "@tiptap/core";
import { useEffect, useState, type ReactNode } from "react";

import { findPeopleAction } from "@/app/spaces/[spaceId]/pages/actions";
import { fileKey, fileUrl } from "@/modules/files/file-views";
import {
  CODE_LANGUAGES,
  COLORS,
  isDate,
  isEmbedUrl,
  MAX_DIAGRAM,
  MAX_DIAGRAM_DESCRIPTION,
  MAX_EXPAND_TITLE,
  MAX_MEDIA_TEXT,
  MEDIA_ALIGNMENTS,
  MAX_STATUS,
  PANEL_KINDS,
  PANELS,
  STATUS_COLORS,
  type ColumnLayout,
} from "@/modules/pages/content-options";

import { Diagram } from "../diagram";
import {
  findNode,
  removeNode,
  setAttributes,
  setColumnLayout,
  sortableColumn,
  sortTable,
  type Found,
} from "./commands";
import type { FileInfos } from "./file-infos";
import { MacroControls } from "./macro-controls";
import type { PeopleNames } from "./people-names";
import { Choice, named, ToolButton } from "./toolbar";

type Props = {
  editor: Editor;
  /** None for a template, which has no people to give tasks to. */
  pageId?: string;
  names?: PeopleNames;
  /** None for a template, which holds no files (D16). */
  infos?: FileInfos;
  embedSites: string[];
};

/** Controls for what the cursor is in. They change the document for everyone. */
export function ContextBar({ editor, pageId, names, infos, embedSites }: Props) {
  const part = (name: string, label: string, controls: (found: Found) => ReactNode) => {
    const found = findNode(editor, name);
    if (!found) return null;
    return (
      <div key={name} role="group" aria-label={label} className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-sidebar p-1.5 text-sm">
        <span>{label}</span>
        {controls(found)}
      </div>
    );
  };
  const set = ({ position }: Found, values: Record<string, unknown>) =>
    setAttributes(editor, position, values);
  const remove = (label: string, found: Found) => (
    <ToolButton onClick={() => removeNode(editor, found)}>{`Remove ${label}`}</ToolButton>
  );

  return (
    <div className="my-2 flex flex-col gap-1">
      {part("status", "Status label", (found) => (
        <>
          <Text
            label="Status text"
            value={String(found.node.attrs.label)}
            max={MAX_STATUS}
            onChange={(label) => {
              if (label.trim()) set(found, { label });
            }}
          />
          <Choice
            label="Status color"
            value={String(found.node.attrs.color)}
            options={named(STATUS_COLORS)}
            onChange={(color) => set(found, { color })}
          />
          {remove("status", found)}
        </>
      ))}
      {pageId && names && part("taskItem", "Task", (found) => (
        <TaskControls
          key={String(found.node.attrs.id)}
          pageId={pageId}
          assignee={found.node.attrs.assigneeId ? names.get(String(found.node.attrs.assigneeId)) : undefined}
          due={(found.node.attrs.due as string | null) ?? ""}
          onAssign={(person) => {
            if (person) names.add(person.id, person.name);
            set(found, { assigneeId: person?.id ?? null });
          }}
          onDue={(due) => set(found, { due: isDate(due) ? due : null })}
        />
      ))}
      {part("codeBlock", "Code block", (found) => (
        <Choice
          label="Language"
          value={String(found.node.attrs.language ?? "")}
          options={[["", "Plain text"], ...CODE_LANGUAGES.map((name) => [name, name] as const)]}
          onChange={(language) => set(found, { language: language || null })}
        />
      ))}
      {part("embed", "Embed", (found) => (
        <>
          <EmbedAddress
            key={found.position}
            value={String(found.node.attrs.url)}
            onChange={(url) => set(found, { url })}
          />
          {remove("embed", found)}
          <span>
            {embedSites.length > 0
              ? `Allowed sites: ${embedSites.join(", ")}`
              : "No sites are allowed yet. Ask an organization administrator."}
          </span>
        </>
      ))}
      {part("diagram", "Diagram", (found) => (
        <div className="w-full">
          <textarea
            autoComplete="off"
            aria-label="Diagram text"
            rows={8}
            maxLength={MAX_DIAGRAM}
            value={String(found.node.attrs.code)}
            onChange={(event) => set(found, { code: event.target.value })}
            className="w-full rounded-md border border-control px-2 py-1 font-mono"
          />
          <Text
            label="Description for people who can't see it"
            value={String(found.node.attrs.description)}
            max={MAX_DIAGRAM_DESCRIPTION}
            onChange={(description) => set(found, { description })}
          />
          {remove("diagram", found)}
          <Diagram code={String(found.node.attrs.code)} description={String(found.node.attrs.description)} />
        </div>
      ))}
      {part("canvas", "Drawing", (found) => remove("drawing", found))}
      {infos && part("media", "File", (found) => (
        <>
          <MediaControls
            key={`${found.position}:${String(found.node.attrs.fileId)}`}
            found={found}
            infos={infos}
            set={(values) => set(found, values)}
          />
          {remove("file", found)}
        </>
      ))}
      {part("table", "Table", (found) => (
        <TableControls editor={editor}>{remove("table", found)}</TableControls>
      ))}
      {part("panel", "Panel", (found) => (
        <>
          <Choice
            label="Panel kind"
            value={String(found.node.attrs.kind)}
            options={PANEL_KINDS.map((kind) => [kind, PANELS[kind].label] as const)}
            onChange={(kind) => set(found, { kind })}
          />
          {remove("panel", found)}
        </>
      ))}
      {part("columns", "Columns", (found) => (
        <>
          <Choice
            label="Column widths"
            value={String(found.node.attrs.layout)}
            options={[
              ["1-1", "Two, equal"],
              ["1-2", "Two, right wider"],
              ["2-1", "Two, left wider"],
              ["1-1-1", "Three, equal"],
            ]}
            onChange={(layout) => setColumnLayout(editor, found, layout as ColumnLayout)}
          />
          {remove("columns", found)}
        </>
      ))}
      {part("expand", "Expand", (found) => (
        <>
          <Text
            label="Expand title"
            value={String(found.node.attrs.title)}
            max={MAX_EXPAND_TITLE}
            onChange={(title) => set(found, { title })}
          />
          {remove("expand", found)}
        </>
      ))}
      <MacroControls editor={editor} />
    </div>
  );
}

function Text(props: { label: string; value: string; max: number; onChange: (value: string) => void }) {
  return (
    <input
      autoComplete="off"
      aria-label={props.label}
      placeholder={props.label}
      value={props.value}
      maxLength={props.max}
      onChange={(event) => props.onChange(event.target.value)}
      className="rounded-md border border-control bg-canvas px-2 py-1"
    />
  );
}

const WIDTHS = [25, 33, 50, 67, 75, 100];

function MediaControls(props: {
  found: Found;
  infos: FileInfos;
  set: (values: Record<string, unknown>) => void;
}) {
  const { infos, set } = props;
  const { attrs } = props.found.node;
  const reference = { fileId: String(attrs.fileId), number: Number(attrs.number) };
  const key = fileKey(reference);
  const [, redraw] = useState(0);
  useEffect(() => infos.listen(() => redraw((count) => count + 1)), [infos]);
  // Someone may have added a newer version since.
  useEffect(() => {
    const [fileId, number] = key.split(":");
    void infos.load([{ fileId, number: Number(number) }]);
  }, [infos, key]);
  const info = infos.get(reference);
  if (!info || info === "missing" || info.state !== "ok") return null;
  const width = attrs.width as number | null;
  const widths = [...new Set([...WIDTHS, ...(width ? [width] : [])])].sort((a, b) => a - b);
  return (
    <>
      <a href={`${fileUrl(info)}?download`} className="text-link">{`${info.name}, version ${info.number}`}</a>
      {info.newest > info.number && (
        <ToolButton onClick={() => set({ number: info.newest })}>Use newest version</ToolButton>
      )}
      {attrs.shown !== "file" && (
        <Choice
          label="Width"
          value={String(width ?? "")}
          options={[["", "Own width"], ...widths.map((item) => [String(item), `${item}%`] as const)]}
          onChange={(value) => set({ width: value ? Number(value) : null })}
        />
      )}
      <Choice
        label="Position"
        value={String(attrs.align ?? "center")}
        options={named(MEDIA_ALIGNMENTS)}
        onChange={(align) => set({ align: align === "center" ? null : align })}
      />
      <Text
        label="Caption"
        value={String(attrs.caption)}
        max={MAX_MEDIA_TEXT}
        onChange={(caption) => set({ caption })}
      />
      {attrs.shown !== "file" && (
        <Text
          label="Alt text, for people who can't see it"
          value={String(attrs.alt)}
          max={MAX_MEDIA_TEXT}
          onChange={(alt) => set({ alt })}
        />
      )}
    </>
  );
}

/** Only a whole address is put in the document. */
function EmbedAddress({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <>
      <input
        autoComplete="off"
        aria-label="Embed address"
        value={text}
        maxLength={2000}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (isEmbedUrl(next.trim())) onChange(next.trim());
        }}
        className="w-72 rounded-md border border-control px-2 py-1"
      />
      {!isEmbedUrl(text.trim()) && <span role="alert">Enter an https address.</span>}
    </>
  );
}

function TaskControls(props: {
  pageId: string;
  assignee: string | undefined;
  due: string;
  onAssign: (person: { id: string; name: string } | undefined) => void;
  onDue: (due: string) => void;
}) {
  const [found, setFound] = useState<{ id: string; name: string }[]>();
  const [query, setQuery] = useState("");
  async function search() {
    const result = await findPeopleAction({ pageId: props.pageId, query }).catch(() => undefined);
    setFound(result?.status === "done" ? (result.people ?? []) : []);
  }
  return (
    <>
      {props.assignee && (
        <>
          <span>{`Assigned to ${props.assignee}`}</span>
          <ToolButton onClick={() => props.onAssign(undefined)}>Unassign</ToolButton>
        </>
      )}
      <input
        autoComplete="off"
        aria-label="Assign to"
        placeholder="Name"
        value={query}
        maxLength={100}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void search();
        }}
        className="rounded-md border border-control bg-canvas px-2 py-1"
      />
      <ToolButton disabled={!query.trim()} onClick={() => void search()}>
        Find
      </ToolButton>
      {found?.map((person) => (
        <ToolButton
          key={person.id}
          onClick={() => {
            props.onAssign(person);
            setFound(undefined);
            setQuery("");
          }}
        >
          {person.name}
        </ToolButton>
      ))}
      {found?.length === 0 && <span role="status">Nobody who can view this page was found.</span>}
      <input
        type="date"
        aria-label="Due date"
        value={props.due}
        onChange={(event) => props.onDue(event.target.value)}
        className="rounded-md border border-control bg-canvas px-2 py-1"
      />
    </>
  );
}

function TableControls({ editor, children }: { editor: Editor; children: ReactNode }) {
  const run = () => editor.chain().focus();
  const sortable = sortableColumn(editor) !== undefined;
  const cell = findNode(editor, "tableCell") ?? findNode(editor, "tableHeader");
  return (
    <>
      <ToolButton onClick={() => run().addRowAfter().run()}>Add row</ToolButton>
      <ToolButton onClick={() => run().addColumnAfter().run()}>Add column</ToolButton>
      <ToolButton onClick={() => run().deleteRow().run()}>Delete row</ToolButton>
      <ToolButton onClick={() => run().deleteColumn().run()}>Delete column</ToolButton>
      <ToolButton onClick={() => run().toggleHeaderRow().run()}>Header row</ToolButton>
      <ToolButton onClick={() => run().toggleHeaderColumn().run()}>Header column</ToolButton>
      <ToolButton disabled={!editor.can().mergeCells()} onClick={() => run().mergeCells().run()}>
        Merge cells
      </ToolButton>
      <ToolButton disabled={!editor.can().splitCell()} onClick={() => run().splitCell().run()}>
        Split cell
      </ToolButton>
      <ToolButton disabled={!sortable} onClick={() => sortTable(editor, false)}>
        Sort up
      </ToolButton>
      <ToolButton disabled={!sortable} onClick={() => sortTable(editor, true)}>
        Sort down
      </ToolButton>
      <Choice
        label="Cell color"
        value={String(cell?.node.attrs.color ?? "")}
        options={[["", "No cell color"], ...named(COLORS)]}
        onChange={(color) => run().setCellAttribute("color", color || null).run()}
      />
      {children}
    </>
  );
}
