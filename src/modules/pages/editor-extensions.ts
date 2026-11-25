import { Mark } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

/** Links hold an address only. The server allows http, https and mailto. */
const Link = Mark.create({
  name: "link",
  inclusive: false,
  excludes: "pageLink",
  addAttributes: () => ({ href: { default: "" } }),
  parseHTML: () => [{ tag: "a[href^='http:'], a[href^='https:'], a[href^='mailto:']" }],
  renderHTML: ({ mark }) => [
    "a",
    { href: String(mark.attrs.href), rel: "noopener noreferrer nofollow", class: "underline" },
    0,
  ],
});

/** Links to pages hold the page's ID, so they survive renames and moves. */
const PageLink = Mark.create({
  name: "pageLink",
  inclusive: false,
  excludes: "link",
  addAttributes: () => ({
    pageId: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-page-id"),
      renderHTML: ({ pageId }: Record<string, unknown>) => ({ "data-page-id": String(pageId) }),
    },
  }),
  parseHTML: () => [{ tag: "span[data-page-id]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", { ...HTMLAttributes, class: "underline" }, 0],
});

/** Must match the schema in content.ts. A test compares them. */
export const editorExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4] },
    codeBlock: false,
    link: false,
    trailingNode: false,
    // Live editing has its own, which undoes only your changes.
    undoRedo: false,
  }),
  Link,
  PageLink,
];
