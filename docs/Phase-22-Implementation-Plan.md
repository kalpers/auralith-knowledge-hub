# Phase 22: Cloud Service Libraries and Icon Packs Implementation Plan

**Status: approved by the owner, 2026-12-14. C1, C2 and D1 to D16 as recommended; schema version 6 is changed in place (D4). D17 and D18 were added by the owner during review the same day; D18 changes C1 for colors.**

## Purpose

Writers can draw architecture diagrams with the services their teams use: AWS, Azure, Microsoft, Databricks and Snowflake. The repository ships our own icons for them. An organization admin may also upload a vendor's official icon pack to their own installation (feature 3.12, Phase 21 C4).

## Starting state, checked 2026-12-14

- Phases 0 to 18 and 21 are accepted. Phase 21 was approved on 2026-12-14 but is **not committed**: it is still uncommitted work on `feat/changes`, on top of `fb8a787`. The last migration is `0022_internal-rename.sql`.
- Tests: 34 unit files, 48 integration files, 17 browser files.
- Content is schema version 6. A drawing's icon shape holds `icon`, one of 16 keys in `SHAPE_ICONS` (`src/modules/pages/content-options.ts`). Its comment already says Phase 22 adds to that list.
- Each icon is path data of our own, drawn by `canvas-drawing.ts` for the reader, the editor preview and the PDF.
- `fflate` and the safe ZIP reading in `src/modules/import-export/zip.ts` already exist, as does the import worker pool (`piscina`).
- No XML parser is installed.
- Organization permissions live in code (`organization-permissions.ts`). Admin lists such as embed sites follow the pattern in `src/modules/organization/embed-sites.ts`.

## Conflicts

None found with `README.md` or the approved features. Two points rest on earlier decisions and are restated so they can be checked:

| ID | Point | How the plan keeps to it |
|---|---|---|
| C1 | Vendor icons belong to their vendors (Phase 21 C4). | The repository ships only icons we draw ourselves. Vendor and product names appear only as plain text labels naming the service. No vendor logos or trade dress. Vendor colors were excluded too, until the owner chose to use them on 2026-12-14 (D18). Official packs live only in the installation that uploads them. |
| C2 | No raw HTML or scripts in content (3.9). Uploaded SVG can hold scripts. | Uploaded SVG is never stored or served as SVG. The server parses it and keeps only an allow-listed tree of shapes, which React draws (D8). |

## Decisions

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Which built-in libraries? | **AWS, Azure, Microsoft (365, Power Platform, Fabric), Databricks and Snowflake, plus Google Cloud and Kubernetes.** About 25 to 35 common services each; the list is in the appendix. | What the owner asked for. Google Cloud and Kubernetes cost little more once the approach exists, and Phase 21 left them to this plan. |
| D2 | What does a built-in service icon look like? | **One of about 28 new category icons of our own (virtual machine, data warehouse, notebook, event bus...), with the service name under it and a small plain-text tag naming the vendor ("AWS", "Snowflake").** Many services share a category icon. | Legally clean and consistent. Hundreds of hand-drawn service icons would cost far more and still couldn't look like the official ones. |
| D3 | How does a shape store it? | **A new optional attribute `service` on icon shapes, one key from a fixed list (`aws.lambda`, `snowflake.warehouse`...). The server derives the category icon and default text from it.** `icon` stays for the 16 generic icons. A shape has at most one of `icon`, `service` and `iconId` (D7). | The server checks every value (3.9). Renaming a service's label later changes no stored content. |
| D4 | Schema version? | **Change version 6 in place, without a version 7.** Phase 21 isn't committed or released, and the change only adds optional values, so every existing version 6 document stays valid. | Avoids freezing a version nobody ran. If the owner would rather Phase 21 be committed first as released, this becomes version 7 with `content-v6.ts` frozen. |
| D5 | Uploaded packs: format? | **One ZIP of SVG files, as vendors ship them, or single SVG files. Folders become categories, file names become icon names.** Up to 25 MB per upload, 3,000 icons per pack, 64 KB per icon after cleanup, 30 packs per organization. PNG is not accepted. | Official AWS, Azure, Databricks and Snowflake packs are SVG. Limits keep the editor palette and storage bounded. |
| D6 | Who manages packs? | **A new organization permission `drawing-icons.manage`, granted to organization admins.** A new admin screen, "Drawing icons", to upload, rename, retire, restore and delete packs. Each change is audited, with no icon data in the audit row. | Matches `templates.manage`. Checked through the `permissions` module, never by role name. |
| D7 | How does a shape use an uploaded icon? | **A new optional attribute `iconId`, a UUID. The server checks its form, not that it exists. An unknown or deleted icon is drawn as a plain placeholder with the shape's text.** | Like a line to a missing shape (Phase 21 D4): a pack removed while someone edits must not stop publishing. |
| D8 | How is uploaded SVG made safe? | **Parse it in a worker with `saxes` (ISC), refusing DOCTYPE, entities other than the five XML ones, and processing instructions. Keep only allow-listed elements and attributes (see Security rules), and store the result as a JSON tree. React builds the SVG from that tree; the PDF uses the existing escaping function.** An icon that can't be cleaned is skipped and named in the upload result. | The same rule as drawings: only checked values become markup. A strict parser avoids XML entity attacks. |
| D9 | Where are uploaded icons stored? | **In two new tables, `drawing_icon_packs` and `drawing_icons`, not in file storage.** | Icons are small. A database row keeps them in one transaction with the pack and in the existing backups. |
| D10 | Who can see uploaded icons? | **Every signed-in member of the organization can list packs and place their icons. Readers receive only the icons a drawing uses, sent with the drawing.** No icon is served on its own address. | Icons are shared organization assets, not page content. Sending them with the drawing means nobody fetches them outside a page they can view. The list path joins the permission matrix (signed out and other organizations refused). |
| D11 | Retire or delete? | **Retire hides a pack from the palette, and drawings keep showing its icons. Delete removes it for good, after a warning that drawings using it will show placeholders.** Page versions are not changed. | Retire is the safe default. Delete is still needed when a licence ends. Versions stay append-only. |
| D12 | Licence of uploaded packs? | **Uploading requires a short "source and licence" note, shown on the admin screen.** The admin is responsible for the vendor's terms. | Keeps a record of where each pack came from, with no legal review in the app. |
| D13 | Finding icons in the editor? | **The palette gets a "Libraries" panel: a search box over every library, then collapsible sections for each library and uploaded pack.** The 16 generic icons stay where they are. | Several hundred icons need search. |
| D14 | Starters? | **The Architecture starter offers a choice of library: generic (as now), AWS, Azure, Databricks or Snowflake, each with a few connected shapes.** | Quick start for the common case. No new insert menu items. |
| D15 | Export and search? | **PDF draws service and uploaded icons. Markdown writes the shape's text and, for a service, its name ("Lambda (AWS)"). Search indexes the service name as well as the shape's text.** | Same outputs as Phase 21. Searching "Snowflake" finds the diagrams that use it. |
| D17 | Names in the palette? Added by the owner, 2026-12-14, during review. | **Every palette item shows its name under its picture, two to a row. Inside a library or pack, the name alone; found items add their library or pack ("Snowpipe (Snowflake)").** | Writers see what an icon is before placing it. The button's accessible name still holds the full name, and contains the visible text. |
| D18 | Vendor colors? Decided by the owner, 2026-12-14, during review. **This changes C1** for colors only: vendor logos, artwork and trade dress other than color stay out of the repository. | **Each vendor's brand color marks its library in the palette (a swatch) and tints its service icons on screen and in the PDF. The vendor's name above the icon mixes 55% brand color with the text color, so it reads at 4.5:1 or more in both modes.** A color the writer picks for a shape still wins. Uploaded icons keep their own colors. Uploading stays with organization admins (D6, confirmed). | The owner's choice. AWS orange, Microsoft green and Snowflake cyan are under 3:1 against white as icon strokes; the service name and vendor tag carry the meaning, so the icon's color is a help, not the only cue. |
| D16 | C4, org charts and data models? | **Not in this phase. Add them to Later in `Feature-Walkthrough.md`.** | They need new shape kinds and layouts, not icons. Keeps Phase 22 to the roadmap's "cloud service libraries and icon packs". |

## License check, 2026-12-14

| Package | Version | License | Brings in |
|---|---|---|---|
| `saxes` | 6.0.0 | ISC | `xmlchars` (MIT) |

Read again after `npm install` and listed in the completion report.

## Tables

`drawing_icon_packs`: `id` UUID, `organization_id`, `name`, `source_note`, `retired_at` TIMESTAMPTZ null, `created_by`, `created_at`, `updated_at`. Unique name per organization.

`drawing_icons`: `id` UUID, `pack_id` (cascade on delete), `name`, `category`, `view_box`, `tree` JSONB, `created_at`. Unique name per pack and category.

Generated with `npm run db:generate`, then reviewed.

## Commands and queries

- **New, needing `drawing-icons.manage`:** upload pack, rename pack, retire pack, restore pack, delete pack, list packs for admin.
- **New, needing a signed-in member:** list icons for the editor palette (names, categories and trees of active packs).
- **Changed:** reading a page, draft, version, compare, include page and export load the uploaded icons their drawings use, from the reader's own organization only.

## Security rules

- **Allowed SVG elements:** `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `defs`, `linearGradient`, `radialGradient`, `stop`, `clipPath`.
- **Allowed attributes:** geometry, `transform`, `viewBox`, fill and stroke attributes, opacity, gradient attributes, and `id`. Every value is checked: numbers, colors, transforms and path data by pattern.
- **Styles:** a `<style>` block is kept only as far as it holds simple class rules for fill, stroke and opacity, which are copied onto the elements. Anything else in it is dropped.
- **References:** only to the same icon (`url(#id)`). IDs get a prefix per icon, so two icons on one page can't clash.
- **Always dropped:** scripts, event attributes, `foreignObject`, `image`, `use`, `a`, `text`, animation and external references.
- **Server checks:** `service` must be on the fixed list and `iconId` must be a UUID. Uploaded trees are checked again when read.
- **No change to the Content Security Policy.**

## Out of scope

C4, org charts and data models (D16). Official vendor icons in the repository. PNG packs. Icons per space or per SBU. Editing single icons in the app. Draw.io or Visio import.

## Tests

- **Unit:**
  - The SVG cleaner keeps real icon shapes, gradients and class styles, and refuses hostile ones: scripts, event attributes, entities, DOCTYPE, external `href`, `foreignObject`, oversized files and ZIP bombs.
  - The schema accepts `service` and `iconId` and refuses unknown services, two icon sources on one shape, and bad IDs.
  - Every service key has a name, vendor and category icon.
  - Rendering of service icons, uploaded icons and placeholders.
  - Markdown and search text.
- **Integration (real PostgreSQL):**
  - Upload a ZIP, then list, rename, retire, restore and delete a pack, all audited.
  - Every pack command is refused to a member without `drawing-icons.manage`.
  - A drawing with uploaded icons published, read, compared and exported to PDF.
  - A deleted pack leaves placeholders, and publishing still works.
  - The permission matrix for the new list path.
- **Browser:**
  - An admin uploads a pack.
  - A writer finds a Snowflake service and an uploaded icon by search, places and connects them, and publishes.
  - A reader sees them in light and dark.
  - The Architecture starter with a library.
  - Axe on the admin screen and the Libraries panel.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes after the reviewed migration
- [ ] Rules broken on purpose are caught: an uploaded SVG with a script, an external reference kept, the icon list open to signed-out users, an unknown service key accepted
- [ ] `docs/Feature-Test-Map.md` updated for 3.12

## Required Phase Completion Report

`docs/Phase-22-Completion-Report.md`, with the same sections as earlier reports.

## Appendix: built-in services (D1)

Names may be adjusted while building. Each maps to one of our category icons.

- **AWS:** EC2, Lambda, ECS, EKS, Fargate, S3, EBS, EFS, RDS, Aurora, DynamoDB, ElastiCache, Redshift, Athena, Glue, EMR, Kinesis, MSK, SQS, SNS, EventBridge, Step Functions, API Gateway, CloudFront, Route 53, VPC, Elastic Load Balancing, IAM, Cognito, KMS, Secrets Manager, CloudWatch, SageMaker, Bedrock.
- **Azure:** Virtual Machines, Functions, App Service, AKS, Container Apps, Blob Storage, Data Lake Storage, SQL Database, Cosmos DB, Cache for Redis, Synapse Analytics, Data Factory, Event Hubs, Service Bus, Event Grid, Logic Apps, API Management, Front Door, Application Gateway, Virtual Network, Load Balancer, Key Vault, Monitor, Machine Learning, OpenAI, Azure Databricks.
- **Microsoft:** Microsoft 365, Teams, SharePoint, Exchange Online, OneDrive, Entra ID, Intune, Defender, Purview, Power BI, Power Apps, Power Automate, Fabric, OneLake, Dynamics 365.
- **Databricks:** Workspace, Notebook, Job, Lakeflow pipeline, Cluster, SQL Warehouse, Unity Catalog, Delta table, Volume, MLflow, Model Serving, Vector Search, Dashboard, Delta Sharing.
- **Snowflake:** Account, Virtual Warehouse, Database, Schema, Table, Dynamic Table, Iceberg Table, Stage, Snowpipe, Stream, Task, Snowpark, Cortex, Streamlit app, Data Sharing, Marketplace.
- **Google Cloud:** Compute Engine, Cloud Run, Cloud Functions, GKE, Cloud Storage, Cloud SQL, Spanner, Firestore, Bigtable, BigQuery, Dataflow, Dataproc, Pub/Sub, Composer, Vertex AI, Load Balancing, Cloud CDN, Cloud DNS, VPC, IAM, Secret Manager, Cloud Monitoring.
- **Kubernetes:** Cluster, Node, Namespace, Pod, Deployment, StatefulSet, DaemonSet, Job, CronJob, Service, Ingress, ConfigMap, Secret, Persistent Volume, Persistent Volume Claim, Horizontal Pod Autoscaler.
