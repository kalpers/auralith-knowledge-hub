# Phase 7: Files and Storage Implementation Plan

**Status: approved by the owner, 2026-11-25. C1 to C5 and D1 to D27 as recommended.**

## Purpose

Pages hold files, images and video (7.1 to 7.6, 3.5), stored on local disk or in S3, with every download authorized.

## Starting state, checked 2026-11-25

- Phase 6 is accepted, and CI passed on `70d052e`, as reported by the owner. A fix for pasting from Word is confirmed by the owner and committed (`4f5fafd`). Its browser tests have not been run in the app.
- There is no file storage. Content is schema version 2. Pasted images are left out and counted.
- Phase 0 D6 left the choice of an S3 test container to this phase.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 7.1 shows a page's files to everyone who can view it, but `README.md` says readers never see the draft. An image added while editing would be visible before publishing. | **A file version added in the editor is visible only to people who can edit, until a published page version uses it. One added in the page's file list is visible at once. This is kept for each file version, so a new version added in a draft stays hidden even when readers see an older one. Readers get the newest version they may see.** | Pasting an image into a draft must not publish it. |
| C2 | 7.3 makes a new version when a filename is uploaded again. If a published page always showed the newest, a page could change without being published. | **Content names the file and its version. The file list offers the newest the person may see. The editor offers "Use newest version", which readers see after publishing.** | Published pages stay as they were published. |
| C3 | 7.6 purges trashed files, but versions are append-only and may use them. | **Purging removes the stored file and its name. Pages and old versions that used it show "This file was deleted". Versions are not changed.** | Otherwise 7.6 can't work. |
| C4 | 2.5 copies pages. A copy that pointed at the original's files would break, or show files to people who can't view the original. | **The copy gets its own files: those its content uses, at those versions. They share the stored bytes until the last one is purged.** | The copier can see them already, and permission follows the new page. |
| C5 | 3.5 and 3.8: pasted pages often link to images on other sites. | **The server never fetches them. They are left out and counted. Images that arrive as files, or inside the pasted text, are uploaded.** | Fetching addresses others choose would let them reach the internal network. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Storage? | **One `FileStorageService` with disk and S3 adapters, chosen by `FILE_STORAGE`. Both pass the same tests.** | `README.md` 3. |
| D2 | Stored names? | **Random IDs. Filenames are only in the database.** | No name can escape the folder or reveal anything. |
| D3 | Disk? | **`FILE_DIRECTORY`, required, outside `public/`. Written to a temporary name, flushed, then renamed.** | A crash leaves no half files. |
| D4 | S3? | **Bucket, region, optional endpoint and keys. Without keys, the machine's role is used. The bucket must block public access, which the guide in Phase 19 covers. S3's own encryption is used.** | Works on AWS without stored keys. |
| D5 | Testing S3? | **Versity S3 Gateway (`versity/versitygw`, Apache-2.0) in Compose and CI, for tests only.** | Free, small, and updated this month. Real AWS is tested in Phase 19. |
| D6 | Uploads? | **Streamed through the web process, one file a request, after checking origin and permission. Permission is checked again when the file is attached.** | Size, type and scanning are enforced in one place. |
| D7 | Size? | **100 MB a file by default. Organization admins set 1 to 500 MB. Counted while streaming, never held in memory.** | 7.2. |
| D8 | Kind of file? | **Decided from the first bytes, never from the name or the browser.** | 7.2. A renamed HTML file must not run. |
| D9 | What may open in the browser? | **PNG, JPEG, GIF, WebP and AVIF images, MP4 and WebM video, MP3, Ogg and WAV audio. Everything else only downloads, including HTML, SVG, PDF and Office.** | 7.2. PDF and text have previews that don't open the file itself. |
| D10 | Download headers? | **`nosniff`, a content policy that allows nothing, same-origin only, attachment unless listed in D9, and private caching that is rechecked each time.** | Two independent guards against a file running as a page. |
| D11 | Downloads from S3? | **Through the web process, with ranges for video. No links straight to S3.** | Such a link would keep working after access is removed. |
| D12 | Who may do what? | **See: view the page (and C1). Add, replace and rename: edit. Trash: delete. Restore and purge: space admins.** | 7.1 and 7.6, as for pages. |
| D13 | Filenames? | **Up to 200 characters, no paths or control characters, compared without regard to case. Unique among a page's untrashed files. Images pasted without a real name get a generated, unique one.** | 7.3. Browsers call every pasted image `image.png`, so each would replace the last. |
| D14 | File versions? | **Kept until the file is purged. Each has size, kind, checksum, uploader and time.** | 7.3. |
| D15 | Media in pages? | **Schema version 3 adds an image, video or file block with width, alignment, caption and alt text. The editor asks for alt text and doesn't require it.** | 3.5. |
| D16 | Adding media? | **Paste, drag, or choose. Progress shows only to the person uploading. The block appears for everyone when the upload is done.** | Nobody sees half an upload. |
| D17 | Media pasted from another page? | **The server copies the file to this page if the person can see it, otherwise leaves it out and says so.** | Content may use only its own page's files. Publishing refuses others. |
| D18 | PDF previews? | **`pdfjs-dist`, drawn to a canvas with its script support off, loaded only when a preview opens.** | The PDF never runs as a page. |
| D19 | Text previews? | **The first 1 MB, as plain text.** | 7.4. |
| D20 | Image sizes and metadata? | **Originals are shown, loaded as they scroll into view. Nothing is resized or removed. The upload help says photos may hold a location.** | Changing people's files silently would surprise them. Resizing needs `sharp`, which v1 can do without. |
| D21 | Virus scanning? | **If `CLAMAV_HOST` is set, each upload is scanned before it is attached. Infected files are refused and audited. If the scanner can't be reached, uploads are refused.** Off by default, with a warning in organization settings. Our own small client for ClamAV's network protocol. | 7.5. Failing open would defeat it. |
| D22 | Removing stored bytes? | **Through the outbox after commit, retried. Hourly, unattached uploads over 24 hours old are removed.** | No network calls in transactions. |
| D23 | Trash? | **Files join the space trash list. 90 days. Trashing or purging a page takes its files with it.** Admins see names only of files they could see. | 7.6 and 2.13. |
| D24 | Limits? | **500 files a page, 5 uploads at once for each person, and 100 media blocks a page.** Space quotas and request rates wait for Phase 17. | Bounds work and storage for now. |
| D25 | Audit? | **Added, replaced, renamed, trashed, restored, purged and refused as infected, with IDs only. Downloads aren't audited.** | 13.7, without filling an append-only log. |
| D26 | Packages? | **`@aws-sdk/client-s3` and `lib-storage` 3.1177.0 (Apache-2.0), `pdfjs-dist` 6.5.438 (Apache-2.0), `file-type` 22.3.0 and `image-size` 2.1.0 (MIT).** | The tree is Apache-2.0, MIT, BSD, ISC and 0BSD, with 0 vulnerabilities, checked today. |
| D27 | A trashed file still used in a page? | **The page shows "This file is not available" until the file is restored. Restoring asks for a new name if there is a clash.** | Trash has the same rules as pages (7.6, 2.12). |

## Tables

| Table | Purpose |
|---|---|
| `stored_objects` | Random key, size, kind, checksum, width and height, scan result, who uploaded it |
| `files` | Page, name, newest version, trashed time and who, version |
| `file_versions` | File, number, stored object, uploader, time, whether readers may see it. Append-only, apart from purging and becoming visible |

`organizations` gains the size limit.

## Screens

File list on a page with upload, versions, preview, rename and trash. Media controls in the editor. Files in the space trash. Size limit and scanning warning in organization settings.

## Security rules

- A file's rights come only from its page, through the `permissions` module, and C1.
- Missing, hidden, trashed and purged files, and files of hidden pages, give one answer.
- Nothing a person uploads is ever served as HTML, script, SVG or XML that can run.
- Names, checksums and contents never reach logs, audit or the outbox.
- Uploads check origin. Addresses are never fetched.

## Out of scope

Office previews, search inside files, video conversion, resizing, quotas and rates (17), moving files with pages between spaces (14), export (15), backups (17), moving between disk and S3, emailed files.

## Tests

- **Unit:** names, kinds from first bytes including disguised and double-kind files, headers, ranges, schema version 3 and its checker, ClamAV replies.
- **Integration:** both adapters against one set of tests; streaming, limits, broken and simultaneous uploads; same name twice; every command's success, refusal, audit and rollback; draft images hidden until published; a draft version of a published file hidden until published; pasted images with the same name; pinned versions; copies, trash, restore, purge and shared bytes; a failing or missing store; scanner clean, infected and unreachable; leftovers removed; memory while uploading 100 MB.
- **Permission matrix:** every new operation, and downloads of current, old, draft-only, trashed and hidden files, for every kind of actor.
- **Access loss:** a download stops being allowed at once.
- **Browser:** upload, paste and drag an image, resize, caption, publish and read; a reader can't see a draft image; replace a file; previews; hostile HTML, SVG, PDF and disguised files run nothing; trash and restore; paste from another page; live editing while uploading.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`, licenses of everything installed
- [ ] Unit and integration tests, in PowerShell, with disk and with the S3 gateway
- [ ] Browser tests, with `next dev` and against the production build
- [ ] The Phase 6 paste fix's browser tests
- [ ] ClamAV tested with a real scanner and the harmless EICAR test file
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 6 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] No name, content or secret in audit, outbox, logs or the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-7-Completion-Report.md`, with the same sections as before.
