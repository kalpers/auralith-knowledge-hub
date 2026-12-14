# Phase 21 Completion Report

**Status: approved by the owner, 2026-12-14. Not committed.** Built as planned: C1 to C4 and D1 to D16. The differences are small and listed below.

## Summary

- **Drawn diagrams (3.12).** A page can hold drawings made of shapes and lines.
  - **Insert menu:** Drawing, Flowchart drawing, Mind map and Architecture drawing, each starting with a few shapes.
  - **Shape sets:** basic, flowchart and mind-map shapes, and 16 generic IT icons of our own.
- **The editor.** "Edit drawing" opens a full-window editor built on React Flow.
  - **Adding and connecting:** shapes come from a palette, and lines are made by dragging from a shape's edge.
  - **Text:** typed in place, or in the side panel.
  - **Mind maps:** Tab adds a child topic, Enter a sibling, and the map lays itself out.
  - **Other tools:** Tidy up, Show all, and the page's own undo.
- **Live editing.** Two people's changes to one drawing merge shape by shape. Each person sees the shapes others have selected, marked with their initials.
- **Reading.** Readers get the drawing as SVG drawn on the server, with a description and a text list of shapes and connections. They download no React Flow.
- **History, search and export.** Search, history, compare, restore, copy, templates, include page, PDF and Markdown all handle drawings.
- **Page links.** A shape's page link is shown only to people who may view that page. Hidden and missing pages are treated alike.
- **Schema.** Content is now schema version 6. Version 5 is frozen as `content-v5.ts`, and its hash is checked in a test.
- **Database.** No migration. No new route. No change to the Content Security Policy.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine` in Docker), Windows 11, Chromium.

**New packages**, pinned and with their licences checked after install:

| Package | Version | License | Brings in (licenses) |
|---|---|---|---|
| `@xyflow/react` | 13.1.0 | MIT | `@xyflow/system`, `zustand`, `classcat`, `react-compiler-runtime` (MIT); `d3-*` (ISC; `d3-ease` BSD-3-Clause) |
| `@dagrejs/dagre` | 3.1.5 | MIT | `@dagrejs/graphlib` (MIT) |

All are free and compatible with AGPL-3.0. React Flow's small attribution link is kept: its `hideAttribution` option is meant for paying subscribers.

## Policies

### Storage (D2 to D5)

- **The block.**
  - A `canvas` block holds `canvasShape` and `canvasLine` nodes. Every attribute is a plain value.
  - `@tiptap/y-tiptap` writes only the attributes that changed, so a move and a recolor of the same shape merge. A unit test and an integration test check this.
- **Strict checking.** The server refuses:
  - unknown nodes and keys;
  - unknown shape kinds, icons, colors, sides, dash styles and arrow styles;
  - numbers that aren't whole or are outside ±100,000;
  - sizes from 8 to 4,000 only;
  - text longer than 200 characters (descriptions 500);
  - repeated IDs;
  - more than 20 drawings, 500 shapes or 800 lines.
- **Defaults are not stored.** Solid lines and end arrows are the defaults, so they are left out.
- **Dangling lines.** A line whose shape is gone is kept and not drawn (D4). Two people's changes can leave one, and publishing still works.
- **Where drawings may go.** The page, columns and expands, like the other wide blocks (D15).

### Reading and export (D7 to D9)

- **One layout for every output.** `canvas-drawing.ts` is pure code that places shapes, wraps text and routes lines as curves between sides.
  - The reader's figure, the editor's preview and the PDF all use it.
  - On screen, React builds the SVG, so text is always escaped.
  - For the PDF, `canvasSvg` builds an SVG string through one escaping function, which has its own tests. It uses the light colors and the PDF's own font, so non-Latin text works (checked in the spike).
- **Accessible reading.**
  - The figure is an image named by the author's description ("Drawing" when there is none).
  - Under it are the links to pages the reader may view, and a "Shapes and connections" list.
- **Markdown.**
  - Free drawings become a Mermaid `flowchart LR`; mind maps become a Mermaid `mindmap` tree.
  - Labels are escaped with Mermaid's entity codes, so text can't break out of a label.
  - Linked pages are listed under the diagram, named by the shape's text.
- **Search and compare.** Search indexes the description and the text of every shape and line. Compare shows a changed drawing whole, old and new, as it does for Mermaid.

### Editing (D6, D12 to D14, D16)

- **Loading.** The editor component loads with `next/dynamic` when "Edit drawing" is first pressed. With an empty browser cache, opening a drawing loads 312 KB more scripts in the production build (857 KB under `next dev`) than the page editor alone.
- **Writing changes.** Every finished gesture is one ProseMirror transaction on the draft: a drag stop, a resize, a connection, a deletion, typed text or a panel change. So the page's undo (D14) and live editing work unchanged.
- **Containers.** Moving a container or lane moves the shapes wholly inside it (D13).
- **Selections.** Others' selections travel in the awareness state as a new `canvas` field.
  - The collaboration process keeps only `{ id, selected }`: up to 50 IDs, each checked.
  - It drops anything else, as it does for other presence fields.
- **Phones.** Phones see the drawing but no "Edit drawing" button (3.11).

## Differences from the plan

- **Smaller changes outside the plan's file list:**
  - The context bar offers "Remove drawing" when a drawing is selected, as it does for other blocks.
  - `useMode` is now exported from `diagram.tsx`.
- **Palette names.** Icon shapes in the palette are named "Add Database icon" and so on. Axe flagged two buttons both named "Add Database", one for the flowchart shape and one for the icon.
- **Accessible names.** Shapes and lines take their names through React Flow's own `ariaLabel`. Axe flags an `aria-label` on a plain `div` or `g`.
- **Tap target.** The "Shapes and connections" summary is at least 24 px tall (WCAG 2.5.8).
- **Keys after typing.** After typing a shape's text, focus goes back to the shape, so Tab and Enter keep working in a mind map.
- **Existing tests that assumed schema version 5 now use `SCHEMA_VERSION`:**
  - `pages-rules.test.ts`;
  - `compare.test.tsx`, which also gained a drawing sample;
  - `tests/integration/pages/pages.test.ts`.

## Incidents

- **Type errors.** The first typecheck found a React Flow 13 rename (`colorMode` became `forceColorMode`) and a type narrowing problem in `canvas-model.ts`. Both are fixed.
- **Attribute name clash.** `data-layout` clashed with the Columns block's parse rule, so the drawing's attribute is `data-canvas-layout`.
- **Compare.** At first compare ignored changes inside a drawing, because its key covered only the block's attributes. It now covers the shapes and lines too.
- **First full integration run:** 7 failures.
  - One was mine: a test expected schema version 5.
  - Six, plus the backup suite, failed because the `test-s3` container wasn't running. `docker compose up -d --wait` started it, and the second full run passed.
- **First full browser run on the production build.** The drawings spec's setup collided with `comments.spec.ts`, which had already created an SBU named "Lookers" in the shared database. The spec now uses its own SBU names, and both files pass together.
- **Loading test fragile in the full run.** In the full `next dev` browser run, "React Flow is loaded only when a drawing is opened" counted 0 bytes. Its page had opened drawings in earlier tests, so the browser served the chunk from its memory cache, which fires no network event. The test now uses a fresh browser context and measures the editor's scripts before and after opening a drawing.
- **Console warning.** The browser console shows ProseMirror's "TextSelection endpoint not pointing into a node with inline content" after inserting or syncing a drawing. It comes from the live-editing plugin restoring the selection of a selected block as a text selection. It changes nothing in the document, and the browser tests pass with it.
- **Spike file.** The PDF spike script is in `.local/spike/`, which git ignores.

## Migrations

None. No database schema file changed, and `npm run db:generate` reports no changes.

## Validation results

| Check | Result |
|---|---|
| `npm ci` | Pass |
| Lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` (with development packages) | 6 (1 low, 4 moderate, 1 critical: `cross-spawn`, `esbuild`, `minimatch`). The same 6 are in the committed lockfile without this phase's packages, so they predate it. Not fixed, and no `--force` |
| `npm run db:generate` | No changes |
| Unit tests | 35 files, 1,000 pass |
| Integration tests, full, PowerShell | 48 files, 4,785 pass, 1 skipped (as before) |
| Browser tests, production build (`CI=1`) | 136 pass: 131 in the full run, and the 5 drawing tests after the SBU name fix, run with `comments.spec.ts` |
| Browser tests, `next dev` | Full run: 134 pass, 1 failed, 1 did not run. The failure was the loading test, which read a browser cache an earlier test had filled (see Incidents). After the fix, the drawings spec passes 5 of 5 under `next dev` and again 5 of 5 on the production build |
| Rules broken on purpose | All 4 caught, see below |

**Rules broken on purpose, all caught:**
- **A shape accepting an extra `svg` attribute:** caught by "refuse SVG in a shape" (unit) and "is refused with markup, extra fields or too many shapes" (integration).
- **Shape page links left out of link resolution:** caught by 1 unit test and 4 integration tests (page, history and compare, Markdown, PDF).
- **Mermaid labels no longer escaping quotes:** caught by "write Mermaid that can't be broken out of".
- **The PDF's SVG text no longer escaping `<` and `>`:** caught by "escape SVG for the PDF".

### New tests

- **Unit:** `src/modules/pages/canvas.test.tsx`, 48 tests. They cover:
  - the schema, the editor round trip, the live document round trip, and 33 refusals;
  - version 5 refusing drawings, and its frozen hash;
  - dangling lines, and the Yjs merge;
  - rendering and hostile text, the view and wrapping;
  - SVG and Mermaid escaping, the mind map tree, search text, links and compare.

  Also: "presence in a drawing" in `live-rules.test.ts`, and a drawing sample in `compare.test.tsx`.
- **Integration:** `tests/integration/pages/canvas.test.ts`, 8 tests:
  - publish and read, and search;
  - link filtering for the page, history, compare and include page;
  - restore, copy and templates;
  - refusals;
  - Markdown and PDF, with link filtering;
  - two clients merging changes to one shape, publishing a line left without its shape.

  Also: drawing presence in `collaboration-server.test.ts`.
- **Browser:** `tests/e2e/drawings.spec.ts`, 5 tests:
  - drawing, connecting by drag, typing, undo and redo, publishing, then reading in light and dark, with axe on the editor and the reader;
  - a mind map grown from the keyboard;
  - two browsers editing one drawing, each seeing the other's selection;
  - React Flow loading only when a drawing is opened;
  - phone width.
- **`docs/Feature-Test-Map.md`** has a row for 3.12.

## Findings

1. **Readers' cost is small.** A drawing is server-drawn SVG. React Flow is loaded only when the drawing editor opens.
2. **The schema version gate works as before.** A browser still on version 5 is asked to reload before it can edit live. Version 5 content is still read, through the frozen checker.

## Decisions for the owner

| Item | Recommendation | Reason |
|---|---|---|
| Phase 22 (cloud libraries and icon upload) | **Plan it next, in `docs/Phase-22-Implementation-Plan.md`, before Phase 19.** | Agreed order (C3). Its icon keys extend D11's list without a new schema version |
| The ProseMirror selection warning | **Accept as is.** | It comes from the live-editing library, changes nothing, and is shown only in the browser console |

## Files changed

- **New:**
  - Content: `src/modules/pages/content-v5.ts`, `canvas-drawing.ts` and `canvas-export.ts`.
  - Components: `src/components/canvas-picture.tsx`, `src/components/editor/canvas-view.tsx`, and in `src/components/canvas/`: `canvas-editor.tsx`, `canvas-model.ts`, `canvas-layout.ts` and `canvas-starters.ts`.
  - Tests: `src/modules/pages/canvas.test.tsx`, `tests/integration/pages/canvas.test.ts` and `tests/e2e/drawings.spec.ts`.
  - Docs: `docs/Phase-21-Implementation-Plan.md` and this report.
- **Changed:**
  - Content: `src/modules/pages/content.ts`, `content-options.ts`, `schema-version.ts` and `editor-extensions.ts`.
  - Search, compare and export: `src/modules/search/search-rules.ts`, `src/modules/versions/compare.ts`, and `src/modules/import-export/markdown-write.ts` and `pdf-write.ts`.
  - Collaboration: `src/modules/collaboration/live-protocol.ts` and `src/collaboration-server/server.ts`.
  - Components: `src/components/page-content.tsx`, `page-editor.tsx`, `template-editor.tsx` and `diagram.tsx`, and `editor/insert-items.ts` and `editor/context-bar.tsx`.
  - Styles: `src/app/content.css`.
  - Packages: `package.json` and `package-lock.json`.
  - Tests: `src/modules/pages/full-editor.test.tsx` and `pages-rules.test.ts`, `src/modules/versions/compare.test.tsx`, `src/modules/collaboration/live-rules.test.ts`, `tests/integration/pages/pages.test.ts` and `tests/integration/collaboration/collaboration-server.test.ts`.
  - Docs: `docs/Feature-Walkthrough.md` (3.12), `docs/Roadmap.md` (Phases 21 and 22) and `docs/Feature-Test-Map.md` (3.12).
