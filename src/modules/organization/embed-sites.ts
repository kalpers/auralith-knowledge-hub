import { and, asc, eq } from "drizzle-orm";

import { appUrl } from "@/config/runtime";
import type { Database } from "@/db";
import { embedSites } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { requirePermission, type Actor } from "@/modules/permissions/authorize";

import { playerFor, readSiteName, type Player } from "./embed-rules";

const MAX_SITES = 200;
const ownHost = () => new URL(appUrl("/")).hostname;

async function loadSites(tx: Transaction, organizationId: string) {
  return tx
    .select({ id: embedSites.id, host: embedSites.host, subdomains: embedSites.subdomains })
    .from(embedSites)
    .where(eq(embedSites.organizationId, organizationId))
    .orderBy(asc(embedSites.host));
}

export async function listEmbedSites(database: Database, actor: Actor | null) {
  return withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "organization.manage-settings");
    return loadSites(tx, user.organizationId);
  });
}

async function auditSite(
  tx: Transaction,
  actor: Actor,
  organizationId: string,
  event: "organization.embed-site-added" | "organization.embed-site-removed",
  siteId: string,
) {
  await writeAuditEvent(tx, {
    organizationId,
    event,
    actor: { type: "user", userId: actor.userId },
    target: { type: "organization", id: organizationId },
    details: { siteId },
    requestId: actor.requestId,
  });
}

/** A site already on the list is a conflict. */
export async function addEmbedSite(
  database: Database,
  actor: Actor | null,
  input: { host: string; subdomains: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "organization.manage-settings");
    const host = readSiteName(input.host);
    if (!host || host === ownHost()) throw new AppError("validation_failed");
    if ((await loadSites(tx, user.organizationId)).length >= MAX_SITES) {
      throw new AppError("validation_failed");
    }
    const [site] = await tx
      .insert(embedSites)
      .values({
        organizationId: user.organizationId,
        host,
        subdomains: input.subdomains,
        addedByUserId: user.id,
      })
      .onConflictDoNothing()
      .returning({ id: embedSites.id });
    if (!site) throw new AppError("conflict");
    await auditSite(tx, actor!, user.organizationId, "organization.embed-site-added", site.id);
  });
}

/** Takes effect on every page at once. */
export async function removeEmbedSite(
  database: Database,
  actor: Actor | null,
  siteId: string,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "organization.manage-settings");
    const [site] = await tx
      .delete(embedSites)
      .where(and(eq(embedSites.id, siteId), eq(embedSites.organizationId, user.organizationId)))
      .returning({ id: embedSites.id });
    if (!site) throw new AppError("not_found");
    await auditSite(tx, actor!, user.organizationId, "organization.embed-site-removed", site.id);
  });
}

/** Where each allowed embed leads. Those not allowed are missing. */
export async function resolveEmbeds(
  tx: Transaction,
  organizationId: string,
  urls: string[],
): Promise<Record<string, Player>> {
  if (urls.length === 0) return {};
  const sites = await loadSites(tx, organizationId);
  return Object.fromEntries(
    urls.flatMap((url) => {
      const player = playerFor(url, sites, ownHost());
      return player ? [[url, player]] : [];
    }),
  );
}

/** Names for someone adding an embed. */
export async function embedSiteNames(tx: Transaction, organizationId: string): Promise<string[]> {
  return (await loadSites(tx, organizationId)).map(({ host }) => host);
}
