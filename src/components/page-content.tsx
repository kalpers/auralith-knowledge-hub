import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import type { Block, Inline, PageContent as Content } from "@/modules/pages/content";

type Links = Record<string, string>;

function InlineNode({ node, links }: { node: Inline; links: Links }): ReactNode {
  if (node.type === "hardBreak") return <br />;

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
      case "link":
        result = (
          <a href={mark.attrs.href} rel="noopener noreferrer nofollow" className="underline">
            {result}
          </a>
        );
        break;
      case "pageLink": {
        // A page the reader can't view looks the same as one that is gone.
        const path = links[mark.attrs.pageId];
        if (path) {
          result = (
            <Link href={path} className="underline">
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

function Inlines({ nodes, links }: { nodes?: Inline[]; links: Links }) {
  return nodes?.map((node, index) => <InlineNode key={index} node={node} links={links} />);
}

function BlockNode({ node, links }: { node: Block; links: Links }): ReactNode {
  switch (node.type) {
    case "paragraph":
      return (
        <p className="my-2 min-h-4">
          <Inlines nodes={node.content} links={links} />
        </p>
      );
    case "heading": {
      // The page's title is the only first-level heading.
      const Heading = (["h2", "h3", "h4", "h5"] as const)[node.attrs.level - 1];
      return (
        <Heading className="mt-4 font-semibold">
          <Inlines nodes={node.content} links={links} />
        </Heading>
      );
    }
    case "bulletList":
      return (
        <ul className="ml-6 list-disc">
          {node.content.map((item, index) => (
            <li key={index}>
              <Blocks nodes={item.content} links={links} />
            </li>
          ))}
        </ul>
      );
    case "orderedList":
      return (
        <ol className="ml-6 list-decimal" start={node.attrs?.start}>
          {node.content.map((item, index) => (
            <li key={index}>
              <Blocks nodes={item.content} links={links} />
            </li>
          ))}
        </ol>
      );
    case "blockquote":
      return (
        <blockquote className="border-l-4 pl-4">
          <Blocks nodes={node.content} links={links} />
        </blockquote>
      );
    case "horizontalRule":
      return <hr className="my-4" />;
  }
}

function Blocks({ nodes, links }: { nodes: Block[]; links: Links }) {
  return nodes.map((node, index) => (
    <Fragment key={index}>
      <BlockNode node={node} links={links} />
    </Fragment>
  ));
}

/** Renders checked content with React, which escapes all text. */
export function PageContent({ content, links }: { content: Content; links: Links }) {
  return (
    <article aria-label="Page content">
      <Blocks nodes={content.content} links={links} />
    </article>
  );
}
