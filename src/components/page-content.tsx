import { common, createLowlight } from "lowlight";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { textblocks } from "@/modules/comments/anchors";
import { fileKey, type FileView } from "@/modules/files/file-views";
import type { Player } from "@/modules/organization/embed-rules";
import type {
  Block,
  Cell,
  Inline,
  PageContent as Content,
  Row,
} from "@/modules/pages/content";
import { PANELS } from "@/modules/pages/content-options";

import { Diagram } from "./diagram";
import { EmbedFrame } from "./embed-frame";
import { Media } from "./media";
import { SortableTable, type SortableRow } from "./sortable-table";

export type References = {
  links: Record<string, string>;
  people: Record<string, string>;
  embeds: Record<string, Player>;
  files: Record<string, FileView>;
  /** Open inline threads the reader may see, which are highlighted. */
  threads?: readonly string[];
  /** Each text block's number, for finding a selection again (see modules/comments/anchors.ts). */
  blockNumbers?: ReadonlyMap<object, number>;
};

/** Longer code is shown plain, because highlighting it would be slow. */
const MAX_HIGHLIGHTED = 50_000;
const lowlight = createLowlight(common);

type HastNode = {
  type: string;
  value?: string;
  children?: HastNode[];
  properties?: { className?: unknown };
};

/** Highlighted code as React elements. Only class names the highlighter makes are kept. */
function highlighted(nodes: HastNode[]): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === "text") return <Fragment key={index}>{node.value}</Fragment>;
    const classes = node.properties?.className;
    return (
      <span key={index} className={Array.isArray(classes) ? classes.join(" ") : undefined}>
        {highlighted(node.children ?? [])}
      </span>
    );
  });
}

function CodeBlock({ node }: { node: Extract<Block, { type: "codeBlock" }> }) {
  const text = node.content?.map((part) => part.text).join("") ?? "";
  const language = node.attrs?.language;
  return (
    // Scrolls sideways, so it can be reached by keyboard.
    <pre className="code-block" tabIndex={0} aria-label={language ? `Code, ${language}` : "Code"}>
      <code>
        {language && text.length <= MAX_HIGHLIGHTED ? highlighted(lowlight.highlight(language, text).children as HastNode[]) : text}
      </code>
    </pre>
  );
}

function InlineNode({ node, to }: { node: Inline; to: References }): ReactNode {
  switch (node.type) {
    case "hardBreak":
      return <br />;
    case "mention":
      return (
        <span className="mention" data-atom="">
          @{to.people[node.attrs.userId] ?? "Unknown person"}
        </span>
      );
    case "status":
      return (
        <span className="status-label" data-color={node.attrs.color} data-atom="">
          {node.attrs.label}
        </span>
      );
  }

  let result: ReactNode = node.text;
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case "bold":
        result = <strong>{result}</strong>;
        break;
      case "italic":
        result = <em>{result}</em>;
        break;
      case "underline":
        result = <u>{result}</u>;
        break;
      case "strike":
        result = <s>{result}</s>;
        break;
      case "code":
        result = <code className="bg-gray-100 px-1">{result}</code>;
        break;
      case "textColor":
        result = <span data-text-color={mark.attrs.color}>{result}</span>;
        break;
      case "highlight":
        result = <span data-highlight={mark.attrs.color}>{result}</span>;
        break;
      case "link":
        result = (
          <a href={mark.attrs.href} rel="noopener noreferrer nofollow" className="underline">
            {result}
          </a>
        );
        break;
      case "pageLink": {
        // A page the reader can't view looks the same as one that is gone.
        const path = to.links[mark.attrs.pageId];
        if (path) {
          result = (
            <Link href={path} className="underline">
              {result}
            </Link>
          );
        }
        break;
      }
      case "comment":
        // Other threads, or ones the reader may not see, leave no trace.
        if (to.threads?.includes(mark.attrs.threadId)) {
          result = (
            <mark className="comment-mark" data-thread={mark.attrs.threadId}>
              {result}
            </mark>
          );
        }
        break;
    }
  }
  return result;
}

export function Inlines({ nodes, to }: { nodes?: Inline[]; to: References }) {
  return nodes?.map((node, index) => <InlineNode key={index} node={node} to={to} />);
}

/** The text of blocks, for sorting. */
function textOf(nodes: Block[], to: References): string {
  return nodes
    .map((node): string => {
      switch (node.type) {
        case "paragraph":
        case "heading":
          return (node.content ?? [])
            .map((part) =>
              part.type === "text"
                ? part.text
                : part.type === "status"
                  ? part.attrs.label
                  : part.type === "mention"
                    ? (to.people[part.attrs.userId] ?? "")
                    : " ",
            )
            .join("");
        case "codeBlock":
          return node.content?.map((part) => part.text).join("") ?? "";
        case "panel":
        case "blockquote":
          return textOf(node.content, to);
        case "bulletList":
        case "orderedList":
        case "taskList":
          return node.content.map((item) => textOf(item.content, to)).join(" ");
        default:
          return "";
      }
    })
    .join(" ")
    .trim();
}

function CellNode({ cell, to, scope }: { cell: Cell; to: References; scope?: "row" | "col" }) {
  const Tag = cell.type === "tableHeader" ? "th" : "td";
  return (
    <Tag
      colSpan={cell.attrs?.colspan}
      rowSpan={cell.attrs?.rowspan}
      scope={Tag === "th" ? scope : undefined}
      data-cell-color={cell.attrs?.color}
    >
      <Blocks nodes={cell.content} to={to} />
    </Tag>
  );
}

function TableNode({ rows, to }: { rows: Row[]; to: References }) {
  const [first, ...rest] = rows;
  const headers = first.content ?? [];
  const hasHeader = headers.length > 0 && headers.every((cell) => cell.type === "tableHeader");
  const body = hasHeader ? rest : rows;
  const widths = (hasHeader ? headers : (rows[0].content ?? [])).flatMap(
    (cell) => cell.attrs?.colwidth ?? Array<number>(cell.attrs?.colspan ?? 1).fill(0),
  );
  const plain = (row: Row) =>
    (row.content ?? []).every(({ attrs }) => !attrs?.colspan && !attrs?.rowspan);
  const sortable =
    hasHeader &&
    body.length > 1 &&
    rows.every((row) => plain(row) && row.content?.length === headers.length);
  const cells = (row: Row) =>
    (row.content ?? []).map((cell, index) => (
      <CellNode key={index} cell={cell} to={to} scope={index === 0 ? "row" : undefined} />
    ));
  const columns = (
    <colgroup>
      {widths.map((width, index) => (
        <col key={index} style={width > 0 ? { width } : undefined} />
      ))}
    </colgroup>
  );

  if (sortable) {
    return (
      <SortableTable
        columns={columns}
        headers={headers.map((cell) => ({
          node: <Blocks nodes={cell.content} to={to} />,
          name: textOf(cell.content, to),
          color: cell.attrs?.color,
        }))}
        rows={body.map(
          (row): SortableRow => ({
            cells: cells(row),
            keys: (row.content ?? []).map((cell) => textOf(cell.content, to)),
          }),
        )}
      />
    );
  }
  return (
    <div className="table-scroll" tabIndex={0} role="group" aria-label="Table">
      <table>
        {columns}
        {hasHeader && (
          <thead>
            <tr>
              {headers.map((cell, index) => (
                <CellNode key={index} cell={cell} to={to} scope="col" />
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>{cells(row)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockNode({ node, to }: { node: Block; to: References }): ReactNode {
  switch (node.type) {
    case "paragraph":
      return (
        <p
          className="my-2 min-h-4"
          style={{ textAlign: node.attrs?.textAlign }}
          data-block={to.blockNumbers?.get(node)}
        >
          <Inlines nodes={node.content} to={to} />
        </p>
      );
    case "heading": {
      // The page's title is the only first-level heading.
      const Heading = (["h2", "h3", "h4", "h5"] as const)[node.attrs.level - 1];
      return (
        <Heading
          className="mt-4 font-semibold"
          style={{ textAlign: node.attrs.textAlign }}
          data-block={to.blockNumbers?.get(node)}
        >
          <Inlines nodes={node.content} to={to} />
        </Heading>
      );
    }
    case "bulletList":
      return (
        <ul className="ml-6 list-disc">
          {node.content.map((item, index) => (
            <li key={index}>
              <Blocks nodes={item.content} to={to} />
            </li>
          ))}
        </ul>
      );
    case "orderedList":
      return (
        <ol className="ml-6 list-decimal" start={node.attrs?.start}>
          {node.content.map((item, index) => (
            <li key={index}>
              <Blocks nodes={item.content} to={to} />
            </li>
          ))}
        </ol>
      );
    case "taskList":
      return (
        <ul className="task-list">
          {node.content.map(({ attrs, content }, index) => {
            const [first] = content;
            return (
              <li key={index}>
                <input
                  type="checkbox"
                  checked={attrs.checked}
                  disabled
                  readOnly
                  aria-label={textOf([first], to) || "Task"}
                />
                <div>
                  <Blocks nodes={content} to={to} />
                  {attrs.assigneeId && (
                    <span className="mention">
                      @{to.people[attrs.assigneeId] ?? "Unknown person"}
                    </span>
                  )}{" "}
                  {attrs.due && <time dateTime={attrs.due}>Due {attrs.due}</time>}
                </div>
              </li>
            );
          })}
        </ul>
      );
    case "blockquote":
      return (
        <blockquote className="border-l-4 pl-4">
          <Blocks nodes={node.content} to={to} />
        </blockquote>
      );
    case "codeBlock":
      return <CodeBlock node={node} />;
    case "horizontalRule":
      return <hr className="my-4" />;
    case "panel": {
      const { label, icon } = PANELS[node.attrs.kind];
      return (
        <div role="note" aria-label={label} data-panel={node.attrs.kind}>
          <span aria-hidden className="panel-icon">
            {icon}
          </span>
          <Blocks nodes={node.content} to={to} />
        </div>
      );
    }
    case "expand":
      return (
        <details className="expand">
          <summary>{node.attrs.title || "More"}</summary>
          <Blocks nodes={node.content} to={to} />
        </details>
      );
    case "columns":
      return <ColumnsNode node={node} to={to} />;
    case "table":
      return <TableNode rows={node.content} to={to} />;
    case "embed":
      return <EmbedFrame url={node.attrs.url} player={to.embeds[node.attrs.url]} />;
    case "diagram":
      return <Diagram code={node.attrs.code} description={node.attrs.description} />;
    case "media":
      return <Media attrs={node.attrs} file={to.files[fileKey(node.attrs)]} />;
  }
}

function ColumnsNode({ node, to }: { node: Extract<Block, { type: "columns" }>; to: References }) {
  return (
    <div data-layout={node.attrs.layout}>
      {node.content.map((column, index) => (
        <div key={index} data-column="">
          <Blocks nodes={column.content} to={to} />
        </div>
      ))}
    </div>
  );
}

export function Blocks({ nodes, to }: { nodes: Block[]; to: References }) {
  return nodes.map((node, index) => (
    <Fragment key={index}>
      <BlockNode node={node} to={to} />
    </Fragment>
  ));
}

/** Renders checked content with React, which escapes all text. */
export function PageContent({
  content,
  id,
  ...to
}: { content: Content; id?: string } & Omit<References, "blockNumbers">) {
  const blockNumbers = new Map<object, number>(
    textblocks(content).map((block, index) => [block, index]),
  );
  return (
    <article aria-label="Page content" className="page-content" id={id}>
      <Blocks nodes={content.content} to={{ ...to, blockNumbers }} />
    </article>
  );
}
