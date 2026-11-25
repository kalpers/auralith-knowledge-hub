import type { ReactNode } from "react";

import type { Change, Comparison as Result, InlineChange, Inside } from "@/modules/versions/compare";
import type { Block, Cell, Column, ListItem, Row, Task } from "@/modules/pages/content";
import { PANELS } from "@/modules/pages/content-options";

import { ComparisonTools } from "./comparison-tools";
import { Blocks, Inlines, type References } from "./page-content";

type Kind = "added" | "removed";
type AnyChange = Change<Block | ListItem | Task | Column | Row | Cell>;
const LABELS = { added: "Added", removed: "Removed", formatted: "Formatting changed" };

/** A place the buttons can go to. */
const stop = (kind: keyof typeof LABELS) => ({ "data-change": kind, tabIndex: -1 });

function Label({ kind }: { kind: keyof typeof LABELS }) {
  return <span className="change-label">{LABELS[kind]}</span>;
}

/** Added or removed text. Said in words too, because not every screen reader reads the elements. */
function Marked({ kind, children }: { kind: Kind; children: ReactNode }) {
  const Tag = kind === "added" ? "ins" : "del";
  return (
    <Tag {...stop(kind)}>
      <span className="sr-only">{LABELS[kind]}: </span>
      {children}
    </Tag>
  );
}

function InlineChanges({ parts, to }: { parts: InlineChange[]; to: References }) {
  return parts.map((part, index) => {
    const text = <Inlines nodes={part.nodes} to={to} />;
    if (part.kind === "same") return <span key={index}>{text}</span>;
    if (part.kind === "formatted") {
      return (
        <span key={index} className="change-formatted" {...stop("formatted")}>
          {text}
          <Label kind="formatted" />
        </span>
      );
    }
    return (
      <Marked key={index} kind={part.kind}>
        {text}
      </Marked>
    );
  });
}

/** A whole block, or what is inside a list item, cell or column. */
function Whole({ kind, nodes, to }: { kind: Kind; nodes: Block[]; to: References }) {
  const Tag = kind === "added" ? "ins" : "del";
  return (
    <Tag className="change-block" {...stop(kind)}>
      <Label kind={kind} />
      <Blocks nodes={nodes} to={to} />
    </Tag>
  );
}

const partsOf = (inside: Inside): AnyChange[] => (inside.type === "nodes" ? inside.parts : []);
const inlineOf = (inside: Inside) => (inside.type === "inline" ? inside.parts : []);

function BlockChanges({ parts, to }: { parts: AnyChange[]; to: References }) {
  return parts.map((part, index) => <BlockChange key={index} part={part as Change<Block>} to={to} />);
}

function BlockChange({ part, to }: { part: Change<Block>; to: References }) {
  if (part.kind === "same") {
    return (
      <div data-same="">
        <Blocks nodes={[part.node]} to={to} />
      </div>
    );
  }
  if (part.kind !== "changed") return <Whole kind={part.kind} nodes={[part.node]} to={to} />;
  return (
    <div>
      {part.settings && (
        <span className="change-formatted" {...stop("formatted")}>
          <Label kind="formatted" />
        </span>
      )}
      <ChangedBlock node={part.node} inside={part.inside} to={to} />
    </div>
  );
}

function ChangedBlock({ node, inside, to }: { node: Block; inside: Inside; to: References }) {
  const blocks = <BlockChanges parts={partsOf(inside)} to={to} />;
  switch (node.type) {
    case "paragraph":
      return (
        <p className="my-2 min-h-4" style={{ textAlign: node.attrs?.textAlign }}>
          <InlineChanges parts={inlineOf(inside)} to={to} />
        </p>
      );
    case "heading": {
      const Heading = (["h2", "h3", "h4", "h5"] as const)[node.attrs.level - 1];
      return (
        <Heading className="mt-4 font-semibold" style={{ textAlign: node.attrs.textAlign }}>
          <InlineChanges parts={inlineOf(inside)} to={to} />
        </Heading>
      );
    }
    case "codeBlock":
      return (
        <pre className="code-block" tabIndex={0} aria-label="Code">
          <code>
            {inside.type === "lines" &&
              inside.parts.map((line, index) =>
                line.kind === "same" ? (
                  <span key={index}>{`  ${line.text}\n`}</span>
                ) : (
                  <Marked key={index} kind={line.kind}>
                    {`${line.kind === "added" ? "+" : "-"} ${line.text}\n`}
                  </Marked>
                ),
              )}
          </code>
        </pre>
      );
    case "bulletList":
      return (
        <ul className="ml-6 list-disc">
          <ItemChanges parts={partsOf(inside)} to={to} />
        </ul>
      );
    case "orderedList":
      return (
        <ol className="ml-6 list-decimal" start={node.attrs?.start}>
          <ItemChanges parts={partsOf(inside)} to={to} />
        </ol>
      );
    case "taskList":
      return (
        <ul className="ml-6 list-none">
          <ItemChanges parts={partsOf(inside)} to={to} />
        </ul>
      );
    case "blockquote":
      return <blockquote className="border-l-4 pl-4">{blocks}</blockquote>;
    case "panel":
      return (
        <div role="note" aria-label={PANELS[node.attrs.kind].label} data-panel={node.attrs.kind}>
          <div>{blocks}</div>
        </div>
      );
    case "expand":
      return (
        <details className="expand" open>
          <summary>{node.attrs.title || "More"}</summary>
          {blocks}
        </details>
      );
    case "columns":
      return (
        <div data-layout={node.attrs.layout}>
          {partsOf(inside).map((part, index) => (
            <div key={index} data-column="">
              <InItem part={part as Change<Column>} to={to} />
            </div>
          ))}
        </div>
      );
    case "table":
      return <TableChanges parts={partsOf(inside) as Change<Row>[]} to={to} />;
    default:
      // Always shown whole.
      return null;
  }
}

/** What is inside an item that holds blocks. */
function InItem({ part, to }: { part: Change<ListItem | Task | Column | Cell>; to: References }) {
  if (part.kind === "same") return <Blocks nodes={part.node.content} to={to} />;
  if (part.kind !== "changed") return <Whole kind={part.kind} nodes={part.node.content} to={to} />;
  return <BlockChanges parts={partsOf(part.inside)} to={to} />;
}

function ItemChanges({ parts, to }: { parts: AnyChange[]; to: References }) {
  return parts.map((part, index) => {
    const item = part as Change<ListItem | Task>;
    return (
      <li key={index}>
        <TaskState part={item} to={to} />
        <InItem part={item} to={to} />
      </li>
    );
  });
}

function taskText({ attrs }: Task, to: References): string {
  return [
    attrs.checked ? "Done" : "Not done",
    attrs.assigneeId && `@${to.people[attrs.assigneeId] ?? "Unknown person"}`,
    attrs.due && `due ${attrs.due}`,
  ]
    .filter(Boolean)
    .join(", ");
}

function TaskState({ part, to }: { part: Change<ListItem | Task>; to: References }) {
  if (part.node.type !== "taskItem") return null;
  const now = taskText(part.node, to);
  if (part.kind !== "changed" || part.old.type !== "taskItem" || !part.settings) {
    return <span>{now}: </span>;
  }
  return (
    <span>
      <Marked kind="removed">{taskText(part.old, to)}</Marked> <Marked kind="added">{now}</Marked>:{" "}
    </span>
  );
}

function TableChanges({ parts, to }: { parts: Change<Row>[]; to: References }) {
  // With rows from both versions, a cell across rows would cover the wrong ones.
  const rowSpans = parts.every(({ kind }) => kind === "same" || kind === "changed");
  return (
    <div className="table-scroll" tabIndex={0} role="group" aria-label="Table">
      <table>
        <tbody>
          {parts.map((part, index) => (
            <tr key={index}>
              {cellsOf(part).map((cell, at) => {
                const Tag = cell.node.type === "tableHeader" ? "th" : "td";
                return (
                  <Tag
                    key={at}
                    colSpan={cell.node.attrs?.colspan}
                    rowSpan={rowSpans ? cell.node.attrs?.rowspan : undefined}
                    data-cell-color={cell.node.attrs?.color}
                  >
                    {cell.kind === "changed" && cell.settings && (
                      <span className="change-formatted" {...stop("formatted")}>
                        <Label kind="formatted" />
                      </span>
                    )}
                    <InItem part={cell} to={to} />
                  </Tag>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function cellsOf(part: Change<Row>): Change<Cell>[] {
  if (part.kind === "changed") return partsOf(part.inside) as Change<Cell>[];
  const { kind, node } = part;
  return (node.content ?? []).map((cell) => ({ kind, node: cell }));
}

/** What changed between two versions, as React elements made from checked content. */
export function Comparison({ result, references }: { result: Result; references: References }) {
  return (
    <>
      {result.shortened && (
        <p role="note">Some of this is too long to compare in detail, so it is shown whole.</p>
      )}
      {!result.changed && <p>Nothing that readers see differs between these versions.</p>}
      <ComparisonTools>
        {result.title.some(({ kind }) => kind !== "same") && (
          <p>
            Title: <InlineChanges parts={result.title} to={references} />
          </p>
        )}
        <BlockChanges parts={result.blocks} to={references} />
      </ComparisonTools>
    </>
  );
}
