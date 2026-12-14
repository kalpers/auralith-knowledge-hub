# Phase 22 Completion Report

**Status: ready for owner review.** Built as planned: C1, C2 and D1 to D16. The small differences are listed below.

The work was committed as `3aa7d98` on `feat/changes` during validation. Later test fixes are not committed:
- the table list in `migrations-and-seed.test.ts`;
- the screen lists in `accounts.spec.ts` and `look-and-feel.spec.ts`;
- the account reset in `drawing-icons.spec.ts`.

This report is also not committed.

## Summary

- **Cloud service libraries (3.12, D1 to D3).** Seven built-in libraries:
  - AWS, Azure, Microsoft, Databricks, Snowflake, Google Cloud and Kubernetes;
  - 147 services in all: AWS 35, Azure 29, Microsoft 15, Databricks 14, Snowflake 16, Google Cloud 22 and Kubernetes 16. These cover the plan's appendix.

  Each service is a shape with:
  - one of 35 new category icons of our own (warehouse, lake, pipeline, stream and others);
  - the vendor's name as a small text tag above the icon;
  - the service name as its text.

  No vendor artwork is in the repository.
- **Uploaded icon packs (D5 to D12).**
  - **Admin screen:** organization admins upload a ZIP of SVG files, or SVG files, on the new "Drawing icons" screen.
    - Folders become categories.
    - Each pack has a name and a "Source and licence" note.
    - Packs can be renamed, retired (hidden from the palette but still drawn) and deleted for good (drawings then show a placeholder).
  - **Who can manage packs:** it needs the new `drawing-icons.manage` permission.
  - **Audit:** every change is audited, with IDs only.
- **Cleaning.** Uploaded SVG is never stored or served as SVG.
  - **Reading:** the file is parsed strictly with `saxes` in a worker thread. A DOCTYPE or a processing instruction is refused.
  - **Storing:** it is stored as a checked tree of allow-listed shapes and values, and checked again every time it is read.
  - **Drawing:** React draws it on screen, and an escaping XML writer draws it for the PDF.
  - **IDs:** every ID gets a prefix per icon instance, so two icons on one page can't clash.
- **The editor (D13, D14).**
  - **Libraries section:** the palette has a "Libraries" section with one search box over the built-in services and the uploaded packs. Each library and pack also has an expandable section.
  - **Starting sets:** "Add a starting set" in the drawing's own panel adds an AWS, Azure, Databricks or Snowflake group of four connected services.
  - **Generic icons:** a service or uploaded icon can be swapped for a generic icon.
- **Reading, export and search (D10, D15).**
  - **Readers:** they receive only the uploaded icons the drawing uses, from their own organization. The same holds for the page, draft, history, compare and include page views.
  - **PDF:** draws service and uploaded icons.
  - **Markdown:** writes, for example, "Raw files, S3 (AWS)".
  - **Search:** indexes service names, so searching "Snowflake" finds the drawings that use it.
- **Schema.** Content schema version 6 was changed in place (D4): shapes gained `service` and `iconId`. The server refuses an unknown service, an `iconId` that isn't a UUID, and more than one icon source on a shape.
- **Database.** Migration `0023_drawing-icons.sql` adds `drawing_icon_packs` and `drawing_icons`.
- **New addresses.** Two new routes:
  - the page `/admin/drawing-icons`;
  - `POST /api/drawing-icons`, the upload route. Server actions are capped at 2 MB, so it is a route, like imports.

  No change to the Content Security Policy.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine` in Docker), Windows 11, Chromium.

**New packages**, pinned, with their licences checked after install:

| Package | Version | License | Brings in (licenses) |
|---|---|---|---|
| `saxes` | 6.0.0 | ISC | `xmlchars` 2.2.0 (MIT) |

Both are free and compatible with AGPL-3.0.

## Policies

### Who may do what (D6, D10)

| Command or query | Needs |
|---|---|
| Upload, list for admin, rename, retire, restore, delete a pack | `drawing-icons.manage` (organization admins) |
| Palette packs, find icons, icon trees by ID | A live session in the organization |
| Icons inside a page, version, compare, include or export | Whatever reading that content already needs. Icons are resolved from the reader's own organization, retired packs included |

- **Admins and content.** Organization admins manage packs without any access to pages. A pack holds no page content, and the admin list shows only pack names, notes, counts and uploaders.
- **Missing packs.** A pack that doesn't exist gives `not_found` to admins. Others are refused before any lookup.

### Uploaded SVG (D5, D8)

- **Limits:**
  - 25 MB per request;
  - 20 MB of cleaned icons per pack;
  - 3,000 icons per pack and 6,000 ZIP entries;
  - 512 KB per SVG file, and 64 KB per cleaned icon;
  - 3,000 nodes per icon, nested at most 32 deep;
  - 30 packs per organization.

  The ZIP reader's existing size and ratio checks apply, and files that aren't SVG are skipped without counting.
- **Kept:**
  - the elements `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `defs`, `linearGradient`, `radialGradient`, `stop` and `clipPath`;
  - attribute values checked by pattern;
  - simple `.class` rules for paint, copied onto elements;
  - `url(#id)` references to the same icon, and `href="#id"` between gradients.
- **Dropped:**
  - scripts and event attributes;
  - `foreignObject`, `image`, `use`, `a`, `text` and animation;
  - external references;
  - any other CSS.
- **Refused:** a DOCTYPE, an entity or a processing instruction. So are files that aren't SVG and files with no size.
- **Reported:** skipped files and their reasons are shown to the admin after upload.

## Differences from the plan

- **Starting sets in the drawing's panel.** D14 said no new Insert menu items. The sets are offered as "Add a starting set" in the drawing's own panel, for free-layout drawings, rather than by changing "Architecture drawing".
- **How the editor gets icon trees.** D10 said icons have no address of their own. The editor gets trees by ID through a server action, which needs a signed-in member. No URL serves SVG.
- **ZIP reader.** `readZip` gained two optional limits: an entry count, and a filter so files that aren't SVG in a pack are skipped without being unpacked.
- **Icon counts.** The admin and palette counts are a join with `count()`. The first version's subquery counted 0; the integration tests found it before any release.
- **Tap targets.** The Libraries panel's section headings are at least 24 px tall (WCAG 2.5.8), after axe flagged them.

## Incidents

- **Type errors.** Two test helpers lacked the new `icons` field (`import-export.test.ts`, `macro-rules.test.tsx`). Fixed.
- **Lint.** `react-hooks/set-state-in-effect` in the Libraries panel. The search page is now derived from state instead of being reset in an effect.
- **First integration run of the new files.** Three failures, all fixed:
  - the icon count subquery above;
  - a test SVG with no size, which the cleaner rightly refused;
  - a service on a rounded shape, which draws no vendor tag. Services are icon shapes in the palette.
- **Browser spec.** The first drafts:
  - signed in an SBU admin as the organization admin;
  - expected 4 lines in the architecture starter, which has 3.

  Both were test mistakes.
- **Full integration run.** One failure: `migrations-and-seed.test.ts` lists every table and needed the two new ones. Fixed and re-run.
- **Full unit run.** In the first full run, the existing PDF test "draws pages with their text, a contents list and working links" took 8.8 s and timed out. It passed alone, and the next full run passed 1,064 of 1,064. It was timing under load, not a change in behavior.
- **First full browser run on the production build.** Three failures, all in test setup or test lists:
  - `accounts.spec.ts` and `look-and-feel.spec.ts` list every screen, and needed `/admin/drawing-icons`. The new screen is now in the sign-in check and in the axe check, in light and dark.
  - `drawing-icons.spec.ts` couldn't create its organization admin, because an earlier file already had one. Like 13 other files, it now runs `reset-accounts.ts` first.
- **Commit during validation.** The owner committed the work as `3aa7d98` while the suites ran. Nothing was lost.

## Migrations

`drizzle/migrations/0023_drawing-icons.sql`, generated with `drizzle-kit generate --name drawing-icons` and reviewed. It:

- creates `drawing_icon_packs` and `drawing_icons`;
- adds checks on name and note lengths;
- adds unique indexes on `(organization, lower(name))` and `(pack, lower(category), lower(name))`;
- adds cascade delete from packs to icons.

`db:roles` grants the runtime role access as before. `npm run db:generate` reports no changes.

## Validation results

| Check | Result |
|---|---|
| `npm ci` | Pass |
| Lint, typecheck | Pass |
| Build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` (with development packages) | 6 (1 low, 4 moderate, 1 critical: `cross-spawn`, `esbuild`, `minimatch`), the same as Phase 21. Not fixed, and no `--force` |
| `npm run db:generate` | No changes |
| Unit tests | 37 files, 1,064 pass (second full run; see Incidents) |
| Integration tests, full, PowerShell | 50 files: 4,868 pass, 1 skipped (as before), 1 failed (the table list). After the fix, that file passes 2 of 2 |
| Browser tests, production build (`CI=1`) | 140 tests. Full run: 119 pass, 3 failed, 18 did not run (see Incidents). After the fixes, the three files involved (`accounts`, `drawing-icons`, `look-and-feel`) pass 22 of 22, covering every test that failed or didn't run |
| Browser tests, `next dev` | BROWSER_DEV |
| Rules broken on purpose | All 4 caught, see below |

**Rules broken on purpose, all caught:**

- **`script` added to the allowed elements:** caught by "drops a script" and "is checked again when read, and anything unexpected makes it unusable".
- **`href` allowing any reference:** caught by "drops a gradient from elsewhere".
- **The icon search open to signed-out users:** caught by the matrix (anonymous, `findDrawingIcons`).
- **An unknown service key accepted:** caught by 3 unit tests ("refuse an unknown service", "refuse a vendor alone", "refuse a service as a key elsewhere") and by the integration test "refuses an unknown service, a non-UUID icon and more than one icon".

### New tests

- **Unit:**
  - `src/modules/drawing-icons/drawing-icons.test.ts`, 36 tests:
    - cleaning vendor-style SVG (class styles, gradients, root paint, size from width and height);
    - 13 things dropped and 12 refused;
    - class rules;
    - stored trees checked again, and PDF XML escaping and prefixes;
    - packs: folders, files that aren't SVG, duplicates, broken and unsafe files, `__MACOSX`, single SVGs, too many icons, a ZIP bomb, and names.
  - `src/modules/pages/cloud-libraries.test.tsx`, 23 tests:
    - the catalog;
    - schema accepts and refuses;
    - rendering of the vendor tag, uploaded icons with prefixes, placeholders and tampered trees;
    - the PDF's SVG, Mermaid, outline and search;
    - tag layout, palette items and starting sets.
- **Integration:**
  - `tests/integration/drawing-icons/drawing-icons.test.ts`, 9 tests:
    - upload and audit;
    - skipped files and refusals, and names;
    - rename, retire, restore and delete, each audited;
    - search with paging and wildcards taken literally;
    - a drawing with a service and an uploaded icon in reading, history, compare, search, Markdown and PDF;
    - a retired pack still drawn, and a deleted one giving a placeholder with versions unchanged;
    - refusals in content;
    - damaged stored trees left out.
  - `tests/integration/permissions/drawing-icon-matrix.test.ts`, 75 cases:
    - 8 kinds of person × 9 operations;
    - a check that every exported operation is covered;
    - no pack changed by the checks;
    - the admin list's fields.
  - `migrations-and-seed.test.ts` lists the two new tables.
- **Browser:** `tests/e2e/drawing-icons.spec.ts`, 4 tests:
  - an organization admin uploads a pack and sees the skipped file, with axe on the screen. An SBU admin gets no link and a 404;
  - a writer finds and places a Snowflake service and an uploaded icon, connects them and publishes. The reader sees both in light and dark, with axe on the editor and the reader;
  - a Snowflake starting set;
  - a retired pack leaves the palette but stays in drawings, and a deleted one leaves a placeholder.
- **Docs:**
  - `docs/Feature-Test-Map.md` has a row for the Phase 22 part of 3.12.
  - `docs/Feature-Walkthrough.md` lists C4 diagrams, org charts and data models as Later (D16).

## Findings

1. **Upload is the only way SVG gets in, and it never comes out as SVG.** Readers and the editor receive checked JSON trees. The PDF writer escapes every value.
2. **Deleting a pack changes no page version.** Drawings keep the icon ID and show a placeholder, so history stays append-only. Re-uploading the pack gives new IDs, so the placeholders stay until a writer places the icons again.
3. **Overlapping shapes have no visible line.** This is Phase 21 behavior. New palette shapes land 16 px apart, so a writer who connects two just-added shapes from the panel sees no line until one is moved. The browser test connects shapes that are clear of each other.

## Decisions for the owner

| Item | Recommendation | Reason |
|---|---|---|
| Overlapping new shapes (finding 3) | **Place each new shape beside the last one, not 16 px from it, in a later small change.** | Avoids a line that seems not to appear. Not a Phase 22 rule, so not changed here |
| Next phase | **Phase 19, as in `docs/Roadmap.md`.** | Phases 21 and 22 were taken out of order (C3) |

## Files changed

- **New:**
  - Modules: `src/modules/drawing-icons/` (`drawing-icons.ts`, `icon-tree.ts`, `svg-clean.ts`, `icon-pack-read.ts`) and `src/modules/pages/cloud-services.ts`.
  - Database: `src/db/schema/drawing-icons.ts`, `drizzle/migrations/0023_drawing-icons.sql` and its snapshot.
  - Screens, routes and actions:
    - `src/app/admin/drawing-icons/page.tsx`;
    - `src/app/api/drawing-icons/route.ts`;
    - `src/app/drawing-icons/actions.ts`;
    - `src/http/icon-packs.ts`.
  - Components: `src/components/icon-pack-upload.tsx`, `uploaded-icon.tsx`, and `canvas/canvas-libraries.tsx` and `canvas/drawing-icon-store.ts`.
  - Tests:
    - `src/modules/drawing-icons/drawing-icons.test.ts` and `src/modules/pages/cloud-libraries.test.tsx`;
    - `tests/integration/drawing-icons/drawing-icons.test.ts` and `tests/integration/permissions/drawing-icon-matrix.test.ts`;
    - `tests/e2e/drawing-icons.spec.ts`.
  - Docs: `docs/Phase-22-Implementation-Plan.md` and this report.
- **Changed:**
  - Content: `src/modules/pages/content.ts`, `content-options.ts`, `editor-extensions.ts`, `canvas-drawing.ts`, `canvas-export.ts`, `references.ts`, `macros.ts` and `pages.ts`.
  - Search: `src/modules/search/search-rules.ts`.
  - Import and export: `src/modules/import-export/zip.ts`, `worker-tasks.ts`, `worker-pool.ts`, `export-model.ts`, `exports.ts` and `pdf-write.ts`.
  - Permissions and audit: `src/modules/permissions/organization-permissions.ts`, and in `src/modules/auditing/`: `audit-event-definitions.ts`, `audit-labels.ts` and `audit-log.ts`.
  - HTTP: `src/app/admin/actions.ts`, `src/http/action-state.ts` and `src/http/page-data.ts`.
  - Components and pages:
    - `src/components/canvas-picture.tsx`, `page-content.tsx` and `app-bar.tsx`;
    - in `src/components/canvas/`: `canvas-editor.tsx`, `canvas-model.ts` and `canvas-starters.ts`;
    - `src/components/editor/canvas-view.tsx`;
    - the page and draft routes under `src/app/spaces/[spaceId]/pages/[slug]/`.
  - Styles: `src/app/content.css`.
  - Database: `src/db/schema/index.ts` and `drizzle/migrations/meta/_journal.json`.
  - Packages: `package.json` and `package-lock.json`.
  - Tests: `import-export.test.ts`, `macro-rules.test.tsx`, `tests/integration/database/migrations-and-seed.test.ts`, and `tests/e2e/accounts.spec.ts` and `look-and-feel.spec.ts`.
  - Docs: `docs/Feature-Walkthrough.md` (3.12, Area 3 Later), `docs/Feature-Test-Map.md` (3.12) and `docs/Phase-21-Completion-Report.md` (status).
