import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/db";
import { pages, spaces, users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { maxFileMegabytes } from "@/modules/files/page-files";
import { pagePath } from "@/modules/pages/page-path";
import { slugify, titleInput } from "@/modules/pages/titles";
import type { Actor, AuthorizedUser } from "@/modules/permissions/authorize";
import { requirePlacement } from "@/modules/permissions/page-access";

import { MAX_IMPORT_ENTRIES, planImport, type ImportPlan, type ImportProblem } from "./import-plan";
import { MAX_UNPACKED_BYTES, isZip, readZip, ZipRefusedError } from "./zip";

// Markdown files or a ZIP, read into a plan and checked against the space (14.2). Nothing is
// stored here: the import itself is src/workflows/import-pages.ts.

const MEGABYTE = 1024 * 1024;

export const importPlace = z.object({ spaceId: z.uuid(), parentId: z.uuid().nullable() });
export type ImportPlace = z.infer<typeof importPlace>;
export type Upload = { name: string; bytes: Uint8Array };

/** Whether the person may put pages there, and the largest file they may add. */
export async function authorizeImport(
  tx: Transaction,
  actor: Actor | null,
  place: ImportPlace,
): Promise<{ user: AuthorizedUser; fileBytes: number }> {
  const user = await requirePlacement(tx, actor, place.spaceId, place.parentId);
  return { user, fileBytes: (await maxFileMegabytes(tx, user.organizationId)) * MEGABYTE };
}

/** Where an import would go, for its screen. Not found unless the person may create pages there. */
export async function getImportPlace(
  database: Database,
  actor: Actor | null,
  place: ImportPlace,
): Promise<{ spaceId: string; spaceName: string; parent: { id: string; title: string; path: string } | null; maxFileMegabytes: number }> {
  return withTransaction(database, async (tx) => {
    const { fileBytes } = await authorizeImport(tx, actor, place);
    const [space] = await tx
      .select({ id: spaces.id, name: spaceName })
      .from(spaces)
      .where(eq(spaces.id, place.spaceId));
    const [parent] = place.parentId
      ? await tx
          .select({ id: pages.id, title: pages.title, slug: pages.slug, spaceId: pages.spaceId })
          .from(pages)
          .where(eq(pages.id, place.parentId))
      : [];
    return {
      spaceId: space.id,
      spaceName: space.name,
      parent: parent ? { id: parent.id, title: parent.title, path: pagePath(parent) } : null,
      maxFileMegabytes: fileBytes / MEGABYTE,
    };
  });
}

/** The name people know a space by. A personal space has its owner's. */
const spaceName = sql<string>`coalesce(${spaces.name}, (select ${users.name} from ${users} where ${users.id} = ${spaces.ownerUserId}) || ' (personal space)')`;

/** One ZIP, or Markdown files. Limits are checked before anything is unpacked (D18). */
export function readUploads(uploads: Upload[], fileBytes: number): ImportPlan {
  if (uploads.length > MAX_IMPORT_ENTRIES) throw new ZipRefusedError("too-many-entries");
  let total = 0;
  for (const upload of uploads) {
    if (upload.bytes.length > fileBytes) throw new ZipRefusedError("file-too-large");
    total += upload.bytes.length;
  }
  if (total > MAX_UNPACKED_BYTES) throw new ZipRefusedError("too-large-unpacked");
  const zips = uploads.filter((upload) => isZip(upload.bytes));
  if (zips.length > 1 || (zips.length === 1 && uploads.length > 1)) throw new ZipRefusedError("not-a-zip");
  const sources =
    zips.length === 1
      ? [...readZip(zips[0].bytes, { fileBytes })].map(([path, bytes]) => ({ path, bytes }))
      : uploads.map((upload) => ({ path: upload.name.split(/[\\/]/).at(-1) ?? upload.name, bytes: upload.bytes }));
  return planImport(sources);
}

export type PreviewedPage = {
  key: string;
  parentKey: string | null;
  title: string;
  problem?: ImportProblem;
  /** A free title, when this one is used in the space or by another page of the import (D15). */
  suggested?: string;
};

/** Titles whose slugs are used in the space by pages not in the trash. */
async function takenSlugs(tx: Transaction, spaceId: string, slugs: string[]): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const rows = await tx
    .select({ slug: pages.slug })
    .from(pages)
    .where(and(eq(pages.spaceId, spaceId), inArray(pages.slug, slugs), isNull(pages.trashedAt)));
  return new Set(rows.map(({ slug }) => slug));
}

/**
 * For each title, whether it clashes with a page in the space or an earlier page of the import.
 * Only people who may create pages here see this, as with TITLE-001.
 */
export async function findClashes(tx: Transaction, spaceId: string, titles: string[]): Promise<boolean[]> {
  const slugs = titles.map(slugify);
  const taken = await takenSlugs(tx, spaceId, slugs);
  const seen = new Set<string>();
  return slugs.map((slug) => {
    const clash = taken.has(slug) || seen.has(slug);
    seen.add(slug);
    return clash;
  });
}

async function suggestTitles(tx: Transaction, spaceId: string, titles: string[]): Promise<(string | undefined)[]> {
  const clashes = await findClashes(tx, spaceId, titles);
  const used = new Set(titles.map(slugify).filter((_, index) => !clashes[index]));
  const out: (string | undefined)[] = [];
  for (const [index, title] of titles.entries()) {
    if (!clashes[index]) {
      out.push(undefined);
      continue;
    }
    let suggestion: string | undefined;
    for (let number = 2; number < 1000 && !suggestion; number += 50) {
      const candidates = Array.from({ length: 50 }, (_, step) => {
        const suffix = ` ${number + step}`;
        return `${[...title].slice(0, 200 - suffix.length).join("").trim()}${suffix}`;
      }).filter((candidate) => titleInput.safeParse(candidate).success);
      const taken = await takenSlugs(tx, spaceId, candidates.map(slugify));
      suggestion = candidates.find((candidate) => !taken.has(slugify(candidate)) && !used.has(slugify(candidate)));
    }
    if (suggestion) used.add(slugify(suggestion));
    out.push(suggestion);
  }
  return out;
}

/** What an import would make, with clashes and problems, before anything is stored. */
export async function previewImport(
  database: Database,
  actor: Actor | null,
  input: ImportPlace & { uploads: Upload[] },
): Promise<{ pages: PreviewedPage[]; skipped: string[]; files: number }> {
  const { fileBytes } = await withTransaction(database, (tx) => authorizeImport(tx, actor, input));
  const plan = readUploads(input.uploads, fileBytes);
  return withTransaction(database, async (tx) => {
    await authorizeImport(tx, actor, input);
    const suggestions = await suggestTitles(tx, input.spaceId, plan.pages.map(({ title }) => title));
    return {
      pages: plan.pages.map((page, index) => ({
        key: page.key,
        parentKey: page.parentKey,
        title: page.title,
        ...(page.problem && { problem: page.problem }),
        ...(suggestions[index] && { suggested: suggestions[index] }),
      })),
      skipped: plan.skipped,
      files: plan.files.size,
    };
  });
}
