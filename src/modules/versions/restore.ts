import type { Database } from "@/db";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { fileKey } from "@/modules/files/file-views";
import { publishFiles, resolveFiles } from "@/modules/files/page-files";
import { resolveEmbeds } from "@/modules/organization/embed-sites";
import { addVersion } from "@/modules/pages/add-version";
import {
  embedUrls,
  fileReferences,
  parseContent,
  readContent,
  SCHEMA_VERSION,
  withoutEmbeds,
  withTaskIds,
  type PageContent,
} from "@/modules/pages/content";
import { auditPage } from "@/modules/pages/page-audit";
import { loadDraft, namesOf, replaceDraft } from "@/modules/pages/replace-draft";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission, type PageRow } from "@/modules/permissions/page-access";

import { loadVersion } from "./versions";

async function loadOld(tx: Transaction, page: PageRow, number: number): Promise<PageContent> {
  const version = await loadVersion(tx, page.id, number);
  if (number === page.currentVersion) throw new AppError("conflict");
  return readContent(version.content, version.schemaVersion);
}

async function refusedEmbeds(
  tx: Transaction,
  organizationId: string,
  content: PageContent,
): Promise<Set<string>> {
  const urls = embedUrls(content);
  const allowed = await resolveEmbeds(tx, organizationId, urls);
  return new Set(urls.filter((url) => !allowed[url]));
}

/** What restoring would put aside, and what can't come back as it was. */
export async function previewRestore(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; number: number },
): Promise<{ people: { id: string; name: string }[]; embeds: number; files: number }> {
  return withTransaction(database, async (tx) => {
    const { page, permissions } = await requirePagePermission(
      tx,
      actor,
      input.pageId,
      "page.edit",
    );
    const content = await loadOld(tx, page, input.number);
    const references = fileReferences(content);
    const views = await resolveFiles(tx, page.id, permissions, references);
    return {
      people: await namesOf(tx, (await loadDraft(tx, page.id)).editorUserIds),
      embeds: (await refusedEmbeds(tx, page.organizationId, content)).size,
      files: references.filter((reference) => views[fileKey(reference)]?.state !== "ok").length,
    };
  });
}

/**
 * Publishes an old version's content as a new version, under the current title. The draft is kept as
 * when it is discarded, and starts again from the restored content. A conflict if someone not in the
 * confirmed list has edited it, or the version is current.
 */
export async function restoreVersion(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    number: number;
    note: string | null;
    confirmedUserIds: string[];
    key: string;
  },
): Promise<{ path: { spaceId: string; slug: string } }> {
  return withTransaction(database, async (tx) => {
    const authorize = () =>
      requirePagePermission(tx, actor, input.pageId, "page.edit", { lock: "page" });
    const { user, page } = await authorize();
    await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "versions.restore",
      key: input.key,
      input: {
        pageId: input.pageId,
        number: input.number,
        note: input.note,
        confirmedUserIds: input.confirmedUserIds,
      },
      authorize: async () => void (await authorize()),
      execute: async () => ({ versionId: await restore(tx, actor!, page, input) }),
    });
    return { path: { spaceId: page.spaceId, slug: page.slug } };
  });
}

async function restore(
  tx: Transaction,
  actor: Actor,
  page: PageRow,
  input: { number: number; note: string | null; confirmedUserIds: string[] },
): Promise<string> {
  const old = await loadOld(tx, page, input.number);
  const draft = await loadDraft(tx, page.id);
  if (draft.editorUserIds.some((id) => !input.confirmedUserIds.includes(id))) {
    throw new AppError("conflict");
  }
  // Written as today's content, so it is checked as today's.
  const content = parseContent(
    withTaskIds(withoutEmbeds(old, await refusedEmbeds(tx, page.organizationId, old))),
  );
  await publishFiles(tx, page.id, fileReferences(content));
  const version = await addVersion(tx, page, {
    title: page.title,
    slug: page.slug,
    content,
    schemaVersion: SCHEMA_VERSION,
    publishedByUserId: actor.userId,
    contributorUserIds: [actor.userId],
    note: input.note,
    restoredFrom: input.number,
  });
  await replaceDraft(tx, actor, draft, {
    title: page.title,
    content,
    schemaVersion: SCHEMA_VERSION,
    editorUserIds: [],
  });
  await auditPage(tx, actor, page, "pages.version-restored", {
    fromNumber: input.number,
    number: version.number,
  });
  return version.id;
}
