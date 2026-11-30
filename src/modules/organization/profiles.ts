import { Readable } from "node:stream";

import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/db";
import { pages, sbuMemberships, sbus, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { logger } from "@/infrastructure/logging/logger";
import { writeOutboxEvent } from "@/infrastructure/outbox/write-outbox-event";
import type { Scanner } from "@/infrastructure/scanning/clamav";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import type { AuditEventName } from "@/modules/auditing/audit-event-definitions";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { detectKind } from "@/modules/files/detect-kind";
import { fileEventDefinitions, RELEASE_DELAY_SECONDS } from "@/modules/files/file-events";
import { pagePath } from "@/modules/pages/page-path";
import { requirePermission, requireUser, type Actor, type AuthorizedUser } from "@/modules/permissions/authorize";
import { pageFilterIn } from "@/modules/permissions/page-access";
import { getSbuPermissions } from "@/modules/permissions/sbu-access";

import { PHOTO_KINDS, type PhotoKind } from "./profile-rules";

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const RECENT_WORK = 20;
/** How many of a person's newest pages are looked at for the ones the viewer may see. */
const RECENT_LOOKED_AT = 500;

type ProfileEvent = Extract<
  AuditEventName,
  "users.title-changed" | "users.photo-changed" | "users.title-removed" | "users.photo-removed"
>;

async function audit(tx: Transaction, actor: Actor, target: { id: string; organizationId: string }, event: ProfileEvent) {
  await writeAuditEvent(tx, {
    organizationId: target.organizationId,
    event,
    actor: { type: "user", userId: actor.userId },
    target: { type: "user", id: target.id },
    details: {},
    requestId: actor.requestId,
  });
}

/** Lets go of stored bytes after commit. */
async function releasePhoto(tx: Transaction, organizationId: string, key: string | null): Promise<void> {
  if (!key) return;
  await writeOutboxEvent(tx, fileEventDefinitions, {
    organizationId,
    event: "files.object-released",
    payload: { key },
    delaySeconds: RELEASE_DELAY_SECONDS,
  });
}

async function loadPerson(tx: Transaction, organizationId: string, userId: string, lock = false) {
  const query = tx
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.organizationId, organizationId)))
    .$dynamic();
  const [person] = lock ? await query.for("no key update") : await query;
  if (!person) throw new AppError("not_found");
  return person;
}

/** Pages the person published or contributed to that the viewer can view, newest first (D15). */
async function recentWork(tx: Transaction, viewer: AuthorizedUser, personId: string) {
  const theirs = sql`(
    select v.page_id, max(v.created_at) as at
    from page_versions v
    where v.published_by_user_id = ${personId} or ${personId}::uuid = any(v.contributor_user_ids)
    group by v.page_id
    order by max(v.created_at) desc
    limit ${RECENT_LOOKED_AT}
  )`;
  const spaceIds = (
    await tx.execute<{ space_id: string }>(
      sql`select distinct p.space_id from ${theirs} t join pages p on p.id = t.page_id where p.trashed_at is null`,
    )
  ).map(({ space_id }) => space_id);
  if (spaceIds.length === 0) return [];
  const rows = await tx.execute<{
    id: string;
    title: string;
    slug: string;
    space_id: string;
    space_name: string;
    at: Date | string;
  }>(sql`
    select ${pages.id} as id, ${pages.title} as title, ${pages.slug} as slug, ${pages.spaceId} as space_id,
      coalesce(s.name, o.name || ' (personal space)') as space_name, t.at
    from ${theirs} t
    join ${pages} on ${pages.id} = t.page_id
    join spaces s on s.id = ${pages.spaceId}
    left join users o on o.id = s.owner_user_id
    where ${pages.trashedAt} is null and ${pageFilterIn(viewer.id, "page.view", spaceIds)}
    order by t.at desc, ${pages.id} desc
    limit ${RECENT_WORK}
  `);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    spaceName: row.space_name,
    at: new Date(row.at),
    path: pagePath({ spaceId: row.space_id, slug: row.slug }),
  }));
}

/**
 * A person's profile, for anyone signed in (D14). Never their email. SBUs only where the viewer may
 * see the SBU's members, or their own (C4).
 */
export async function getProfile(database: Database, actor: Actor | null, userId: string) {
  return withTransaction(database, async (tx) => {
    const viewer = await requireUser(tx, actor);
    const person = await loadPerson(tx, viewer.organizationId, userId);
    if (person.status === "anonymized") {
      return { id: person.id, name: person.name, anonymized: true as const };
    }
    const memberships = await tx
      .select({ id: sbus.id, name: sbus.name })
      .from(sbuMemberships)
      .innerJoin(sbus, eq(sbus.id, sbuMemberships.sbuId))
      .where(eq(sbuMemberships.userId, person.id))
      .orderBy(asc(sql`lower(${sbus.name})`), asc(sbus.id));
    const shownSbus = [];
    for (const sbu of memberships) {
      if (person.id === viewer.id || (await getSbuPermissions(tx, viewer, sbu.id)).has("sbu.view-members")) {
        shownSbus.push(sbu);
      }
    }
    return {
      id: person.id,
      name: person.name,
      anonymized: false as const,
      deactivated: person.status === "deactivated",
      title: person.title,
      photo: person.photoChangedAt ? photoPath(person.id, person.photoChangedAt) : null,
      sbus: shownSbus,
      recentWork: await recentWork(tx, viewer, person.id),
      isMe: person.id === viewer.id,
      mayRemove: viewer.permissions.has("users.manage") && person.id !== viewer.id,
    };
  });
}

export function photoPath(userId: string, changedAt: Date): string {
  return `/api/people/${userId}/photo?v=${changedAt.getTime()}`;
}

export const titleInput = z
  .string()
  .transform((value) => value.normalize("NFC").replace(/[\p{C}]/gu, " ").replace(/\s+/g, " ").trim())
  .refine((value) => [...value].length <= 100 && value.isWellFormed())
  .transform((value) => (value === "" ? null : value));

export async function setMyTitle(database: Database, actor: Actor | null, title: string | null): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor, { lock: true });
    await tx
      .update(users)
      .set({ title, version: sql`${users.version} + 1` })
      .where(eq(users.id, user.id));
    await audit(tx, actor!, user, "users.title-changed");
  });
}

/** Reads all of a body, refusing more than the limit. */
async function readLimited(body: AsyncIterable<Uint8Array>, limit: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw new AppError("too_large");
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

/** PNG, JPEG or WebP up to 2 MB, recognized by its bytes. Never SVG (D17). */
export async function setMyPhoto(
  database: Database,
  services: { storage: FileStorageService; scanner: Scanner | undefined },
  actor: Actor | null,
  body: AsyncIterable<Uint8Array>,
): Promise<{ path: string }> {
  await withTransaction(database, (tx) => requireUser(tx, actor));
  const bytes = await readLimited(body, MAX_PHOTO_BYTES);
  const kind = await detectKind(bytes, true);
  if (!(PHOTO_KINDS as readonly string[]).includes(kind)) throw new AppError("validation_failed");
  if (services.scanner) {
    let clean: boolean;
    try {
      clean = await services.scanner(Readable.from([bytes]));
    } catch (error) {
      logger.error("Scanning a photo failed", { error });
      throw new AppError("scanner_unavailable");
    }
    if (!clean) throw new AppError("infected");
  }
  const key = crypto.randomUUID();
  try {
    await services.storage.write(key, Readable.from([bytes]));
  } catch (error) {
    logger.error("Storing a photo failed", { error });
    throw new AppError("storage_unavailable");
  }
  try {
    return await withTransaction(database, async (tx) => {
      // Checked again, as storing may have taken a while.
      const user = await requireUser(tx, actor, { lock: true });
      const [before] = await tx.select({ key: users.photoKey }).from(users).where(eq(users.id, user.id));
      const [after] = await tx
        .update(users)
        .set({
          photoKey: key,
          photoKind: kind as PhotoKind,
          photoChangedAt: sql`clock_timestamp()`,
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, user.id))
        .returning({ changedAt: users.photoChangedAt });
      await releasePhoto(tx, user.organizationId, before.key);
      await audit(tx, actor!, user, "users.photo-changed");
      return { path: photoPath(user.id, after.changedAt!) };
    });
  } catch (error) {
    await services.storage.remove(key).catch((removal: unknown) => {
      logger.error("Removing an unused photo failed", { error: removal });
    });
    throw error;
  }
}

async function clearPhoto(tx: Transaction, person: { id: string; organizationId: string; photoKey: string | null }) {
  await tx
    .update(users)
    .set({ photoKey: null, photoKind: null, photoChangedAt: null, version: sql`${users.version} + 1` })
    .where(eq(users.id, person.id));
  await releasePhoto(tx, person.organizationId, person.photoKey);
}

export async function removeMyPhoto(database: Database, actor: Actor | null): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor, { lock: true });
    const person = await loadPerson(tx, user.organizationId, user.id);
    if (!person.photoKey) return;
    await clearPhoto(tx, person);
    await audit(tx, actor!, user, "users.photo-changed");
  });
}

/** An organization admin removes something unsuitable from someone's profile (D16). */
export async function removeProfileItem(
  database: Database,
  actor: Actor | null,
  input: { userId: string; item: "title" | "photo" },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const admin = await requirePermission(tx, actor, "users.manage");
    const person = await loadPerson(tx, admin.organizationId, input.userId, true);
    if (input.item === "title") {
      if (person.title === null) return;
      await tx
        .update(users)
        .set({ title: null, version: sql`${users.version} + 1` })
        .where(eq(users.id, person.id));
      await audit(tx, actor!, person, "users.title-removed");
    } else {
      if (!person.photoKey) return;
      await clearPhoto(tx, person);
      await audit(tx, actor!, person, "users.photo-removed");
    }
  });
}

/** When a person is anonymized (13.6, D16). Part of that command's transaction. */
export async function forgetProfile(
  tx: Transaction,
  person: { id: string; organizationId: string; photoKey: string | null },
): Promise<void> {
  await tx.update(users).set({ title: null }).where(eq(users.id, person.id));
  if (person.photoKey) await clearPhoto(tx, person);
}

/** A photo, for anyone signed in, while the person isn't anonymized. A missing one is not found. */
export async function openPhoto(database: Database, actor: Actor | null, userId: string) {
  return withTransaction(database, async (tx) => {
    const viewer = await requireUser(tx, actor);
    const [person] = await tx
      .select({ key: users.photoKey, kind: users.photoKind, changedAt: users.photoChangedAt, status: users.status })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.organizationId, viewer.organizationId)));
    if (!person?.key || !person.kind || !person.changedAt || person.status === "anonymized") {
      throw new AppError("not_found");
    }
    return { key: person.key, kind: person.kind, changedAt: person.changedAt };
  });
}

