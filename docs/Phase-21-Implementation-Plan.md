# Phase 21: Drawn Diagrams Implementation Plan

**Status: approved by the owner, 2026-12-13. C1 to C3 and D1 to D10 as recommended. Details below D10 follow from them.**

## Purpose

Writers can draw diagrams on a page by placing and connecting shapes, as well as writing Mermaid text (3.10). Phase 21 brings the drawing block itself: basic shapes, flowcharts, mind maps and generic IT shapes, edited by several people at once, read by everyone who can view the page, and kept in history, search and export (feature 3.12). Cloud vendor libraries (AWS, Azure, Microsoft, Databricks and others) and icon pack uploads are Phase 22, with their own plan.

## Starting state, checked 2026-12-13

- Phases 0 to 18 are accepted. The branch `feat/changes` is clean at `fb8a787`. The last migration is `0022_internal-rename.sql`.
- Tests: 32 unit files, 47 integration files, 16 browser files.
- Content is schema version 5 (`src/modules/pages/schema-version.ts`). Versions 1 to 4 are kept as frozen checkers (`content-v1.ts` to `content-v4.ts`). The collaboration process refuses a browser with another schema version.
- Mermaid diagrams are a `diagram` block holding text, drawn in the browser as an image (`src/components/diagram.tsx`, Phase 6 D15).
- Live drafts are Yjs documents synced through `@tiptap/y-tiptap`. It writes only the attributes of a node that changed (checked in its `updateYFragment`), so two people changing different nodes merge.
- pdfmake 0.3.15 already brings `@pdfmake/svg-to-pdfkit`, so a PDF can hold an SVG drawing.

## Conflicts, decided by the owner on 2026-12-13

| ID | Conflict | Decision | Reason |
|---|---|---|---|
| C1 | 15.2 and `README.md` 1 say whiteboards are not planned. | **A drawing is a block inside a page, never a page or canvas of its own.** It is published, versioned, restricted and exported with the page. | Keeps the contract. A whiteboard would be a new kind of content. |
| C2 | 3.10 approved Mermaid only. | **New feature 3.12, Drawn diagrams, added to `Feature-Walkthrough.md`.** Mermaid stays as it is. | A new approved feature, recorded where features live. |
| C3 | The roadmap ends with Phases 19 and 20. | **Phases 21 and 22 are added and built before 19, so v1 is released with them.** No document is renumbered. | Release (19) should ship what v1 holds. |
| C4 | Vendor icons belong to their vendors, and their terms don't clearly allow shipping them inside an AGPL-3.0 project. | **Phase 21 ships no vendor icons. Phase 22 ships our own generic icons, and an organization admin may upload official packs to their own installation.** | Only free, AGPL-compatible content in the repository. |

## Decisions

| ID | Question | Decision | Reason |
|---|---|---|---|
| D1 | Libraries? | **`@xyflow/react` 13.1.0 (MIT) for the editor, `@dagrejs/dagre` 3.1.5 (MIT) for automatic layout.** Pinned. Licenses of everything they bring in are checked at install (see below). | Free and AGPL-compatible. |
| D2 | Storage? | **A `canvas` block holding `canvasShape` and `canvasLine` nodes, one node per shape or line, with only plain values as attributes. Schema version 6. Version 5 is kept as `content-v5.ts`, unchanged.** | Yjs then merges two people's changes shape by shape, and drafts, versions, restore, copy, move, templates and undo work with no new table. |
| D3 | What can a shape hold? | **ID, kind, position, size, text, a color from the existing 8, an icon from a fixed list (icon shapes only), and a page ID.** Nothing else: no HTML, SVG, addresses or free styles. | The server checks every value (3.9). |
| D4 | Lines? | **ID, from and to shape, the side of each, text, solid or dashed, arrows none, at the end or both, and a color.** A line whose shape was removed is accepted and not drawn. | Two people's changes can leave one, and it must not stop publishing. |
| D5 | Limits? | **20 drawings a page, 500 shapes and 800 lines each, 200 characters of text per shape or line, 500 for the description. The 1 MB page limit stays.** | Bounds what a reader's browser and the server do. |
| D6 | Editing? | **The editor shows the drawing with an Edit drawing button, which opens a full-window editor. A move or resize is sent when the drag ends. The shapes others have selected show their color and initials. Desktop and tablet; phones read.** | 3.11 and 4.1. Fewer updates on the wire. |
| D7 | Reading? | **The server draws the drawing as SVG from the checked data, with all text escaped by React, in light and dark. Readers don't download React Flow. The figure has the author's description and a list of shapes and connections.** | Small, safe and accessible. |
| D8 | Export? | **PDF: the same drawing as SVG, in light colors. Markdown: a `mermaid` block (flowchart or mind map), which loses positions, plus the shape list.** No import back into a drawing. | One renderer, and Markdown stays text. |
| D9 | Search and history? | **Shape and line text is searchable. Compare shows the old and new drawing whole, as it does for Mermaid.** | It is text people read. |
| D10 | Links to pages? | **A shape can link to a page by ID. Readers who can't view that page see no link, as with page links in text. Covered by the permission matrix.** | 2.11 and the filtering rule. |

### Details that follow

| ID | Question | Decision | Reason |
|---|---|---|---|
| D11 | Shape kinds? | **Basic: rectangle, rounded, ellipse, text, note, container. Flowchart: terminal, decision, data, document, database, subprocess, lane (process is the rectangle). Mind map: central topic, topic. Generic IT: an icon shape with one of 16 icons of our own (server, database, queue, storage, user, group, browser, mobile, firewall, load balancer, network, API, cloud, function, container image, key).** | What the owner asked for that needs no vendor content. Our own icons are simple path data, drawn here. |
| D12 | Drawing kinds? | **A drawing is free or a mind map. Inserting offers Blank, Flowchart, Mind map and Architecture, each starting with a few shapes.** In a mind map, Tab adds a child, Enter a sibling, and the layout is automatic. | Mind maps lay themselves out; the others are placed by hand, with Tidy up. |
| D13 | Containers? | **Containers and lanes are drawn under everything else. Moving one moves the shapes inside it. No stored parent.** | Nothing to keep consistent when two people edit. |
| D14 | Undo? | **The editor's own undo, which with live editing undoes only your changes.** | Same as the rest of the page. |
| D15 | Where it may go? | **Where a Mermaid diagram may go: the page, columns and expands.** | Same as the existing wide blocks. |
| D16 | Loading? | **React Flow is loaded only when someone opens the drawing editor.** | Pages and the editor stay as quick as now. |

## License check, 2026-12-13

| Package | Version | License | Brings in |
|---|---|---|---|
| `@xyflow/react` | 13.1.0 | MIT | `@xyflow/system`, `zustand`, `classcat`, `react-compiler-runtime` |
| `@dagrejs/dagre` | 3.1.5 | MIT | `@dagrejs/graphlib` |

Everything they bring in is read again after `npm install` and listed in the completion report.

## Tables

None. Drawings are page content.

## Commands and queries

No new ones. Changed: publish, get page, get draft, compare, export, include page and search read drawings through the existing content code.

## Security rules

- The server checks every node, attribute and value of a drawing, and refuses anything it doesn't know (3.9).
- Readers' SVG is built by React from checked values, so text can't become markup. The PDF's SVG text is escaped by one function with its own tests.
- Shape page links go through the same resolution as text page links, so hidden and missing pages look the same (10.7).
- No change to the Content Security Policy: drawings use inline SVG and styles, which it allows.

## Out of scope

Vendor service libraries and icon upload (Phase 22), Google Cloud, Kubernetes, C4, org charts and data models (Phase 22 plan), Draw.io or Visio import, image download, freehand drawing, comments on single shapes, Markdown import into drawings.

## Tests

- **Unit:** the schema accepts drawings and refuses hostile ones (extra keys, unknown kinds, bad values, limits); lines to missing shapes are accepted; versions 1 to 5 stay readable; the editor schema matches `content.ts`; search text; Mermaid export and its escaping; the SVG string's escaping; drawing layout; compare.
- **Integration:** publish, read, restore, copy and a template with a drawing; two clients changing different shapes of one drawing at once through the collaboration process; the permission matrix for shape page links in the page, include page, history, compare and exports.
- **Browser:** insert, add, connect and label shapes; a mind map by keyboard; two browsers editing one drawing; publish and read in light and dark; phone width reads; accessibility check of the editor and the drawing; React Flow loads only when the editor opens.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes
- [ ] Rules broken on purpose are caught: a shape with script text, an extra attribute, a link to a hidden page
- [ ] `docs/Feature-Test-Map.md` has a row for 3.12

## Required Phase Completion Report

`docs/Phase-21-Completion-Report.md`, with the same sections as earlier reports.
