import { and, asc, count, eq, ilike, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/db";
import { drawingIconPacks, drawingIcons, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { readIconPackInWorker } from "@/modules/import-export/worker-pool";
import { requirePermission, requireUser, type Actor, type AuthorizedUser } from "@/modules/permissions/authorize";

import type { PackRead, PackUpload, SkipReason } from "./icon-pack-read";
import { readIconTree, type IconView } from "./icon-tree";

// Icon packs an organization admin uploads for drawings (3.12, Phase 22 D5 to D12). Managing them
// needs drawing-icons.manage. Every signed-in member may find and use active packs' icons, and
// readers receive the icons a drawing uses with the drawing (D10).

export const MAX_PACKS = 30;
/** Icons found at once in the palette. */
export const FOUND_AT_ONCE = 60;
/** Icon trees asked for at once by the editor. */
export const TREES_AT_ONCE = 200;

/** Plain text on one line, without control characters. */
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{C}]*$/u);
export const packNameInput = oneLine(100);
export const sourceNoteInput = oneLine(500);

type PackEvent =
  | "organization.icon-pack-renamed"
  | "organization.icon-pack-retired"
  | "organization.icon-pack-restored"
  | "organization.icon-pack-deleted";

async function audit(tx: Transaction, actor: Actor, user: AuthorizedUser, event: PackEvent, packId: string) {
  await writeAuditEvent(tx, {
    organizationId: user.organizationId,
    event,
    actor: { type: "user", userId: actor.userId },
    target: { type: "organization", id: user.organizationId },
    details: { packId },
    requestId: actor.requestId,
  });
}

const isNameTaken = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";

async function requireFreeName(tx: Transaction, organizationId: string, name: string, except?: string) {
  const [taken] = await tx
    .select({ id: drawingIconPacks.id })
    .from(drawingIconPacks)
    .where(and(eq(drawingIconPacks.organizationId, organizationId), sql`lower(${drawingIconPacks.name}) = lower(${name})`));
  if (taken && taken.id !== except) throw new AppError("conflict");
}

export type UploadedPack = { packId: string; icons: number; skipped: { path: string; reason: SkipReason }[] };

/**
 * Reads, cleans and stores a pack. The files are read in a worker between two transactions, so no
 * transaction waits on them; authorization is checked in both.
 */
export async function uploadIconPack(
  database: Database,
  actor: Actor | null,
  input: { name: string; sourceNote: string; uploads: PackUpload[] },
): Promise<UploadedPack> {
  const name = packNameInput.parse(input.name);
  const sourceNote = sourceNoteInput.parse(input.sourceNote);
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "drawing-icons.manage");
    await requireFreeName(tx, user.organizationId, name);
  });
  const read: PackRead = await readIconPackInWorker(input.uploads);
  return withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "drawing-icons.manage");
    // Packs are added one at a time, so the limit holds.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('drawing-icon-packs'), hashtext(${user.organizationId}))`);
    const [{ packs }] = await tx
      .select({ packs: count() })
      .from(drawingIconPacks)
      .where(eq(drawingIconPacks.organizationId, user.organizationId));
    if (packs >= MAX_PACKS) throw new AppError("validation_failed");
    await requireFreeName(tx, user.organizationId, name);
    let packId: string;
    try {
      [{ id: packId }] = await tx
        .insert(drawingIconPacks)
        .values({ organizationId: user.organizationId, name, sourceNote, createdByUserId: user.id })
        .returning({ id: drawingIconPacks.id });
    } catch (error) {
      if (isNameTaken(error)) throw new AppError("conflict");
      throw error;
    }
    for (let start = 0; start < read.icons.length; start += 500) {
      // Names are made unique as they are read; one the database sees as the same is left out.
      await tx
        .insert(drawingIcons)
        .values(
          read.icons.slice(start, start + 500).map((icon) => ({
            packId,
            organizationId: user.organizationId,
            name: icon.name,
            category: icon.category,
            tree: icon.tree,
          })),
        )
        .onConflictDoNothing();
    }
    await writeAuditEvent(tx, {
      organizationId: user.organizationId,
      event: "organization.icon-pack-added",
      actor: { type: "user", userId: actor!.userId },
      target: { type: "organization", id: user.organizationId },
      details: { packId, icons: read.icons.length },
      requestId: actor!.requestId,
    });
    return { packId, icons: read.icons.length, skipped: read.skipped };
  });
}

export type AdminPack = {
  id: string;
  name: string;
  sourceNote: string;
  retired: boolean;
  icons: number;
  createdAt: Date;
  createdBy: string;
};

/** For the admin screen: every pack, retired ones too. */
export async function listIconPacks(database: Database, actor: Actor | null): Promise<AdminPack[]> {
  return withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "drawing-icons.manage");
    const rows = await tx
      .select({
        id: drawingIconPacks.id,
        name: drawingIconPacks.name,
        sourceNote: drawingIconPacks.sourceNote,
        retiredAt: drawingIconPacks.retiredAt,
        createdAt: drawingIconPacks.createdAt,
        createdBy: users.name,
        icons: count(drawingIcons.id),
      })
      .from(drawingIconPacks)
      .innerJoin(users, eq(users.id, drawingIconPacks.createdByUserId))
      .leftJoin(drawingIcons, eq(drawingIcons.packId, drawingIconPacks.id))
      .where(eq(drawingIconPacks.organizationId, user.organizationId))
      .groupBy(drawingIconPacks.id, users.name)
      .orderBy(asc(sql`lower(${drawingIconPacks.name})`));
    return rows.map(({ retiredAt, ...row }) => ({ ...row, retired: retiredAt !== null }));
  });
}

/** One of the organization's packs, locked for the change. Others look missing. */
async function requirePack(tx: Transaction, user: AuthorizedUser, packId: string) {
  const [pack] = await tx
    .select({ id: drawingIconPacks.id, retiredAt: drawingIconPacks.retiredAt })
    .from(drawingIconPacks)
    .where(and(eq(drawingIconPacks.id, packId), eq(drawingIconPacks.organizationId, user.organizationId)))
    .for("update");
  if (!pack) throw new AppError("not_found");
  return pack;
}

export async function renameIconPack(database: Database, actor: Actor | null, input: { packId: string; name: string }): Promise<void> {
  const name = packNameInput.parse(input.name);
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "drawing-icons.manage");
    await requirePack(tx, user, input.packId);
    await requireFreeName(tx, user.organizationId, name, input.packId);
    try {
      await tx.update(drawingIconPacks).set({ name }).where(eq(drawingIconPacks.id, input.packId));
    } catch (error) {
      if (isNameTaken(error)) throw new AppError("conflict");
      throw error;
    }
    await audit(tx, actor!, user, "organization.icon-pack-renamed", input.packId);
  });
}

/** Retired packs leave the palette; drawings keep showing their icons (D11). */
export async function setIconPackRetired(
  database: Database,
  actor: Actor | null,
  input: { packId: string; retired: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "drawing-icons.manage");
    const pack = await requirePack(tx, user, input.packId);
    if ((pack.retiredAt !== null) === input.retired) return;
    await tx
      .update(drawingIconPacks)
      .set({ retiredAt: input.retired ? sql`now()` : null })
      .where(eq(drawingIconPacks.id, input.packId));
    await audit(tx, actor!, user, input.retired ? "organization.icon-pack-retired" : "organization.icon-pack-restored", input.packId);
  });
}

/** Gone for good. Drawings that used its icons show placeholders; page versions are unchanged (D11). */
export async function deleteIconPack(database: Database, actor: Actor | null, packId: string): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "drawing-icons.manage");
    await requirePack(tx, user, packId);
    await tx.delete(drawingIconPacks).where(eq(drawingIconPacks.id, packId));
    await audit(tx, actor!, user, "organization.icon-pack-deleted", packId);
  });
}

export type PalettePack = { id: string; name: string; icons: number };

/** Active packs, for the editor's palette. Any signed-in member (D10). */
export async function listPalettePacks(database: Database, actor: Actor | null): Promise<PalettePack[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return tx
      .select({
        id: drawingIconPacks.id,
        name: drawingIconPacks.name,
        icons: count(drawingIcons.id),
      })
      .from(drawingIconPacks)
      .leftJoin(drawingIcons, eq(drawingIcons.packId, drawingIconPacks.id))
      .where(and(eq(drawingIconPacks.organizationId, user.organizationId), isNull(drawingIconPacks.retiredAt)))
      .groupBy(drawingIconPacks.id)
      .orderBy(asc(sql`lower(${drawingIconPacks.name})`));
  });
}

export type FoundIcon = { id: string; name: string; category: string; packId: string; packName: string };

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Icons of active packs whose name or category holds the words, a page at a time. */
export async function findDrawingIcons(
  database: Database,
  actor: Actor | null,
  input: { packId?: string; query: string; offset: number },
): Promise<{ icons: FoundIcon[]; more: boolean }> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const words = input.query.trim().split(/\s+/).filter(Boolean).slice(0, 5);
    const rows = await tx
      .select({
        id: drawingIcons.id,
        name: drawingIcons.name,
        category: drawingIcons.category,
        packId: drawingIconPacks.id,
        packName: drawingIconPacks.name,
      })
      .from(drawingIcons)
      .innerJoin(drawingIconPacks, eq(drawingIconPacks.id, drawingIcons.packId))
      .where(
        and(
          eq(drawingIcons.organizationId, user.organizationId),
          eq(drawingIconPacks.organizationId, user.organizationId),
          isNull(drawingIconPacks.retiredAt),
          input.packId ? eq(drawingIconPacks.id, input.packId) : undefined,
          ...words.map((word) => ilike(sql`${drawingIcons.name} || ' ' || ${drawingIcons.category}`, `%${escapeLike(word)}%`)),
        ),
      )
      .orderBy(asc(sql`lower(${drawingIconPacks.name})`), asc(drawingIcons.category), asc(drawingIcons.name), asc(drawingIcons.id))
      .limit(FOUND_AT_ONCE + 1)
      .offset(input.offset);
    return { icons: rows.slice(0, FOUND_AT_ONCE), more: rows.length > FOUND_AT_ONCE };
  });
}

/** Checked trees of the organization's icons, retired packs' too, by ID. Missing ones are left out. */
export async function resolveDrawingIcons(
  tx: Transaction,
  organizationId: string,
  iconIds: string[],
): Promise<Record<string, IconView>> {
  if (iconIds.length === 0) return {};
  const rows = await tx
    .select({ id: drawingIcons.id, name: drawingIcons.name, tree: drawingIcons.tree })
    .from(drawingIcons)
    .where(and(eq(drawingIcons.organizationId, organizationId), inArray(drawingIcons.id, iconIds)));
  return Object.fromEntries(
    rows.flatMap((row) => {
      const tree = readIconTree(row.tree);
      return tree ? [[row.id, { id: row.id, name: row.name, tree }]] : [];
    }),
  );
}

/** For the drawing editor, which draws icons already placed and those in the palette. */
export async function getDrawingIcons(database: Database, actor: Actor | null, iconIds: string[]): Promise<IconView[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return Object.values(await resolveDrawingIcons(tx, user.organizationId, iconIds.slice(0, TREES_AT_ONCE)));
  });
}
