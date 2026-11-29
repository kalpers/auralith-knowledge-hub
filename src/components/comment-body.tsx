import Link from "next/link";
import type { ReactNode } from "react";

import type { CommentBlock, CommentBody as Body, CommentInline } from "@/modules/comments/comment-content";

type Names = { people: Record<string, string>; links: Record<string, string> };

function InlineNode({ node, to }: { node: CommentInline; to: Names }): ReactNode {
  if (node.type === "hardBreak") return <br />;
  if (node.type === "mention") {
    return <span className="mention">@{to.people[node.attrs.userId] ?? "Unknown person"}</span>;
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
      case "strike":
        result = <s>{result}</s>;
        break;
      case "code":
        result = <code className="rounded bg-hover px-1">{result}</code>;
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
    }
  }
  return result;
}

function Blocks({ nodes, to }: { nodes: CommentBlock[]; to: Names }): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "paragraph":
        return (
          <p key={index} className="min-h-4">
            {node.content?.map((part, at) => <InlineNode key={at} node={part} to={to} />)}
          </p>
        );
      case "bulletList":
      case "orderedList": {
        const List = node.type === "bulletList" ? "ul" : "ol";
        return (
          <List key={index} start={node.type === "orderedList" ? node.attrs?.start : undefined}>
            {node.content.map((item, at) => (
              <li key={at}>
                <Blocks nodes={item.content} to={to} />
              </li>
            ))}
          </List>
        );
      }
      case "codeBlock":
        return (
          <pre key={index} className="code-block" tabIndex={0} aria-label="Code">
            <code>{node.content?.map((part) => part.text).join("")}</code>
          </pre>
        );
    }
  });
}

/** A checked comment, rendered with React, which escapes all text. */
export function CommentBody({ body, ...to }: { body: Body } & Names) {
  return (
    <div className="comment-body">
      <Blocks nodes={body.content} to={to} />
    </div>
  );
}
