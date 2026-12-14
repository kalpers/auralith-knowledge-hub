import { common, createLowlight } from "lowlight";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { textblocks } from "@/modules/comments/anchors";
import type { IconView } from "@/modules/drawing-icons/icon-tree";
import { fileKey, fileUrl, sizeText, type FileView } from "@/modules/files/file-views";
import type { Player } from "@/modules/organization/embed-rules";
import type {
  Block,
  Cell,
  Inline,
  Macro,
  PageContent as Content,
  Row,
} from "@/modules/pages/content";
import { MACRO_NAMES, MACRO_TYPES, PANELS } from "@/modules/pages/content-options";
import { headingsOf, macroSummary, type Heading } from "@/modules/pages/macro-rules";
import type { ChildPage, Included, ListedPage, MacroResult } from "@/modules/pages/macros";

import { CanvasPicture } from "./canvas-picture";
import { Diagram } from "./diagram";
import { EmbedFrame } from "./embed-frame";
import { Media } from "./media";
import { SortableTable, type SortableRow } from "./sortable-table";
import { VerificationTag } from "./verification-tag";
import { formatDay } from "@/components/dates";

export type References = {
  links: Record<string, string>;
  people: Record<string, string>;
  embeds: Record<string, Player>;
  files: Record<string, FileView>;
  /** Uploaded icons that drawings use, by ID (Phase 22 D10). */
  icons?: Record<string, IconView>;
  /** Set inside an included page, to keep its names apart from the page's own. */
  prefix?: string;
  /** Open inline threads the reader may see, which are highlighted. */
  threads?: readonly string[];
  /** Each text block's number, for finding a selection again (see modules/comments/anchors.ts). */
  blockNumbers?: ReadonlyMap<object, number>;
  /** Each macro's result, in the order of the content. Without them, macros show their settings. */
  macros?: readonly MacroResult[];
  macroNumbers?: ReadonlyMap<object, number>;
  /** The content's headings, with their anchors. */
  headings?: readonly Heading[];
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
        result = <code className="rounded bg-hover px-1">{result}</code>;
        break;
      case "textColor":
        result = <span data-text-color={mark.attrs.color}>{result}</span>;
        break;
      case "highlight":
        result = <span data-highlight={mark.attrs.color}>{result}</span>;
        break;
      case "link":
        result = (
          <a href={mark.attrs.href} rel="noopener noreferrer nofollow" className="text-link">
            {result}
          </a>
        );
        break;
      case "pageLink": {
        // A page the reader can't view looks the same as one that is gone.
        const path = to.links[mark.attrs.pageId];
        if (path) {
          result = (
            <Link href={path} className="text-link">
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
          className="min-h-4"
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
          id={to.headings?.find((heading) => heading.node === node)?.id}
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
    case "canvas":
      // Links to pages the reader can't view are left out, as in text (D10).
      return <CanvasPicture canvas={node} links={to.links} icons={to.icons} prefix={to.prefix} />;
    default:
      return <MacroBlock node={node} to={to} />;
  }
}

/** Shown where a macro has no results: in drafts and comparisons (D4, D11). */
export function MacroCard({ macro, title }: { macro: Macro; title?: string }) {
  return (
    <div className="macro macro-card" role="note" data-macro={macro.type}>
      {macroSummary(macro, title)}
    </div>
  );
}

function MacroFrame({ macro, children }: { macro: Macro; children: ReactNode }) {
  return (
    <section className="macro" aria-label={MACRO_NAMES[macro.type]} data-macro={macro.type}>
      {children}
    </section>
  );
}

const day = (date: Date) => formatDay(date);

function ChildList({ pages }: { pages: ChildPage[] }) {
  return (
    <ul className="ml-6 list-disc">
      {pages.map((page) => (
        <li key={page.id}>
          <Link href={page.path} className="text-link">
            {page.title}
          </Link>
          <VerificationTag state={page.verification} />
          {page.children.length > 0 && <ChildList pages={page.children} />}
        </li>
      ))}
    </ul>
  );
}

function PageList({ pages, recent }: { pages: ListedPage[]; recent?: boolean }) {
  if (pages.length === 0) return <p>No pages.</p>;
  return (
    <ul className="ml-6 list-disc">
      {pages.map((page) => (
        <li key={page.id}>
          <Link href={page.path} className="text-link">
            {page.title}
          </Link>
          <VerificationTag state={page.verification} />{" "}
          <span>
            in {page.spaceName}
            {recent && `, published ${day(page.publishedAt)} by ${page.publishedBy}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TableOfContents({ headings, maxLevel }: { headings: readonly Heading[]; maxLevel: number }) {
  const shown = headings.filter(({ level }) => level <= maxLevel);
  if (shown.length === 0) return <p>No headings.</p>;
  return (
    <nav aria-label="Table of contents">
      <ul>
        {shown.map((heading) => (
          <li key={heading.id} style={{ marginLeft: `${(heading.level - 1) * 1.5}rem` }}>
            <a href={`#${heading.id}`} className="text-link">
              {heading.text || "Untitled heading"}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Another page's published content, for the same reader. */
function IncludedPage({ page, prefix }: { page: Included; prefix: string }) {
  return (
    <div className="included-page">
      <p>
        From{" "}
        <Link href={page.path} className="text-link">
          {page.title}
        </Link>
      </p>
      <ContentBody content={page.content} prefix={prefix} to={page} />
    </div>
  );
}

function MacroBlock({ node, to }: { node: Macro; to: References }) {
  const number = to.macroNumbers?.get(node);
  const result = number === undefined ? undefined : to.macros?.[number];
  if (!result || result.type !== node.type) return <MacroCard macro={node} />;
  let body: ReactNode;
  switch (result.type) {
    case "tableOfContents":
      body = (
        <TableOfContents
          headings={to.headings ?? []}
          maxLevel={node.type === "tableOfContents" ? node.attrs.maxLevel : 3}
        />
      );
      break;
    case "childPages":
      body = result.pages.length === 0 ? <p>No child pages.</p> : <ChildList pages={result.pages} />;
      break;
    case "includePage":
      switch (result.state) {
        case "shown":
          body = <IncludedPage page={result.page} prefix={`i${number}-`} />;
          break;
        case "link":
          body = (
            <p>
              <Link href={result.path} className="text-link">
                {result.title}
              </Link>
            </p>
          );
          break;
        case "self":
          body = <p role="note">A page can&apos;t include itself.</p>;
          break;
        case "none":
          body = <p role="note">No page chosen.</p>;
          break;
        default:
          // The same for missing, hidden, trashed and never-published pages (D7).
          body = <p role="note">Not found or no access</p>;
      }
      break;
    case "labelPages":
      body =
        node.type === "labelPages" && node.attrs.labels.length === 0 ? (
          <p>No labels chosen.</p>
        ) : (
          <PageList pages={result.pages} />
        );
      break;
    case "recentPages":
      body = <PageList pages={result.pages} recent />;
      break;
    case "fileList":
      body =
        result.files.length === 0 ? (
          <p>No files.</p>
        ) : (
          <ul className="ml-6 list-disc">
            {result.files.map((file) => (
              <li key={file.fileId}>
                <a href={`${fileUrl(file)}?download`} className="break-all text-link">
                  {file.name}
                </a>{" "}
                <span>
                  {sizeText(file.size)}, {day(file.uploadedAt)}
                </span>
              </li>
            ))}
          </ul>
        );
      break;
  }
  return <MacroFrame macro={node}>{body}</MacroFrame>;
}

const isMacro = (node: { type: string }): node is Macro =>
  (MACRO_TYPES as readonly string[]).includes(node.type);

/** Each macro's number in the order of the content, as the server works out their results. */
function macroNumbers(content: Content): Map<object, number> {
  const numbers = new Map<object, number>();
  const step = (nodes: readonly { type: string; content?: unknown }[]) => {
    for (const node of nodes) {
      if (isMacro(node)) numbers.set(node, numbers.size);
      else if (Array.isArray(node.content)) step(node.content as { type: string; content?: unknown }[]);
    }
  };
  step(content.content);
  return numbers;
}

/** Content with its own headings and macros. */
function ContentBody({
  content,
  to,
  prefix = "",
}: {
  content: Content;
  to: References;
  prefix?: string;
}) {
  return (
    <Blocks
      nodes={content.content}
      to={{
        ...to,
        macroNumbers: macroNumbers(content),
        headings: headingsOf(content, prefix),
        prefix,
      }}
    />
  );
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
}: { content: Content; id?: string } & Omit<References, "blockNumbers" | "macroNumbers" | "headings">) {
  const blockNumbers = new Map<object, number>(
    textblocks(content).map((block, index) => [block, index]),
  );
  return (
    <article aria-label="Page content" className="page-content" id={id}>
      <ContentBody content={content} to={{ ...to, blockNumbers }} />
    </article>
  );
}
