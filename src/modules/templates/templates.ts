import { and, asc, count, eq, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { organizations, pageVersions, spaces, templates, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import type { AuditDetails, AuditEventName } from "@/modules/auditing/audit-event-definitions";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { embedSiteNames } from "@/modules/organization/embed-sites";
import {
  EMPTY_CONTENT,
  parseContent,
  readContent,
  SCHEMA_VERSION,
  type PageContent,
} from "@/modules/pages/content";
import { requirePermission, type Actor, type AuthorizedUser } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";
import {
  requireManagedTemplate,
  requireTemplateManager,
  requireTemplateUse,
  targetOf,
  type TemplateTarget,
} from "@/modules/permissions/template-access";

import { isStarterKey, STARTER_KEYS, type StarterKey } from "./starter-keys";
import { STARTERS } from "./starters";
import { asTemplateContent, assertTemplateContent, MAX_TEMPLATES } from "./template-rules";

type TemplateEvent = Extract<AuditEventName, `templates.${string}`>;

/** Audited with the scope and ID, never the name or content (D20). */
async function auditTemplate<E extends TemplateEvent>(
  tx: Transaction,
  actor: Actor,
  user: AuthorizedUser,
  target: { type: "template" | "organization"; id: string },
  sbuId: string | null,
  event: E,
  details: AuditDetails<E>,
) {
  await writeAuditEvent(tx, {
    organizationId: user.organizationId,
    event,
    actor: { type: "user", userId: user.id },
    target,
    sbuId,
    details,
    requestId: actor.requestId,
  });
}

function scopeFilter(organizationId: string, target: TemplateTarget) {
  switch (target.scope) {
    case "organization":
      return and(eq(templates.organizationId, organizationId), eq(templates.scope, "organization"));
    case "sbu":
      return and(eq(templates.scope, "sbu"), eq(templates.sbuId, target.sbuId));
    case "space":
      return and(eq(templates.scope, "space"), eq(templates.spaceId, target.spaceId));
  }
}

const listed = {
  id: templates.id,
  name: templates.name,
  description: templates.description,
  updatedAt: templates.updatedAt,
  updatedBy: users.name,
};

async function hiddenStarters(tx: Transaction, organizationId: string): Promise<StarterKey[]> {
  const [row] = await tx
    .select({ hidden: organizations.hiddenStarterTemplates })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  return (row?.hidden ?? []).filter(isStarterKey);
}

const starterList = (hidden: StarterKey[]) =>
  STARTER_KEYS.map((key) => ({
    key,
    name: STARTERS[key].name,
    description: STARTERS[key].description,
    hidden: hidden.includes(key),
  }));

/** A scope's templates, for those who manage them. Organization admins also see the starters. */
export async function listScopeTemplates(database: Database, actor: Actor | null, target: TemplateTarget) {
  return withTransaction(database, async (tx) => {
    const { user } = await requireTemplateManager(tx, actor, target);
    const rows = await tx
      .select(listed)
      .from(templates)
      .innerJoin(users, eq(users.id, templates.updatedByUserId))
      .where(scopeFilter(user.organizationId, target))
      .orderBy(asc(sql`lower(${templates.name})`), asc(templates.id));
    return {
      templates: rows,
      starters: starterList(await hiddenStarters(tx, user.organizationId)),
    };
  });
}

/** For the template's editor. Its scope's managers only. */
export async function getTemplate(database: Database, actor: Actor | null, templateId: string) {
  return withTransaction(database, async (tx) => {
    const { user, template } = await requireManagedTemplate(tx, actor, templateId);
    return {
      id: template.id,
      target: targetOf(template),
      name: template.name,
      description: template.description,
      content: readContent(template.content, template.schemaVersion),
      version: template.version,
      embedSites: await embedSiteNames(tx, user.organizationId),
    };
  });
}

export type TemplateSource =
  | { from: "blank" }
  | { from: "starter"; key: StarterKey }
  | { from: "page"; pageId: string };

async function sourceContent(
  tx: Transaction,
  actor: Actor | null,
  source: TemplateSource,
): Promise<{ content: PageContent; leftOut: number }> {
  if (source.from === "blank") return { content: EMPTY_CONTENT, leftOut: 0 };
  if (source.from === "starter") return { content: STARTERS[source.key].content, leftOut: 0 };
  // The page's current published version, as its readers see it (D17).
  const { page } = await requirePagePermission(tx, actor, source.pageId, "page.view");
  const [version] = await tx
    .select({ content: pageVersions.content, schemaVersion: pageVersions.schemaVersion })
    .from(pageVersions)
    .where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, page.currentVersion ?? 0)));
  if (!version) throw new AppError("validation_failed");
  return asTemplateContent(readContent(version.content, version.schemaVersion));
}

/** Adds a template to a scope: blank, from a starter or from a page (D17, D18). */
export async function createTemplate(
  database: Database,
  actor: Actor | null,
  input: { target: TemplateTarget; name: string; description: string; source: TemplateSource },
): Promise<{ id: string; leftOut: number }> {
  return withTransaction(database, async (tx) => {
    const { user, sbuId } = await requireTemplateManager(tx, actor, input.target, { lock: true });
    const { content, leftOut } = await sourceContent(tx, actor, input.source);
    const [{ total }] = await tx
      .select({ total: count() })
      .from(templates)
      .where(scopeFilter(user.organizationId, input.target));
    if (total >= MAX_TEMPLATES) throw new AppError("validation_failed");
    await assertNameFree(tx, user.organizationId, input.target, input.name);
    const [row] = await tx
      .insert(templates)
      .values({
        organizationId: user.organizationId,
        scope: input.target.scope,
        sbuId: input.target.scope === "sbu" ? input.target.sbuId : null,
        spaceId: input.target.scope === "space" ? input.target.spaceId : null,
        name: input.name,
        description: input.description,
        content: assertTemplateContent(parseContent(content)),
        schemaVersion: SCHEMA_VERSION,
        createdByUserId: user.id,
        updatedByUserId: user.id,
      })
      .returning({ id: templates.id });
    await auditTemplate(tx, actor!, user, { type: "template", id: row.id }, sbuId, "templates.created", {
      scope: input.target.scope,
      from: input.source.from,
    });
    return { id: row.id, leftOut };
  });
}

export type SaveTarget = { target: TemplateTarget; label: string };

/**
 * Where someone may save a page they can view as a template: its space, its SBU and the
 * organization, each only if they manage that scope's templates (D14, D17).
 */
export async function listSaveTargets(
  database: Database,
  actor: Actor | null,
  pageId: string,
): Promise<{ page: { id: string; title: string; published: boolean }; targets: SaveTarget[] }> {
  return withTransaction(database, async (tx) => {
    const { page } = await requirePagePermission(tx, actor, pageId, "page.view");
    const [space] = await tx.select().from(spaces).where(eq(spaces.id, page.spaceId));
    const candidates: SaveTarget[] = [
      { target: { scope: "space", spaceId: space.id }, label: "This space" },
      ...(space.sbuId
        ? [{ target: { scope: "sbu", sbuId: space.sbuId } as const, label: "This space's SBU" }]
        : []),
      { target: { scope: "organization" }, label: "Everyone in the organization" },
    ];
    const targets: SaveTarget[] = [];
    for (const candidate of candidates) {
      // A refusal is the check's own, not a failed statement, so the transaction stays usable.
      try {
        await requireTemplateManager(tx, actor, candidate.target);
        targets.push(candidate);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
    }
    return {
      page: { id: page.id, title: page.title, published: page.currentVersion !== null },
      targets,
    };
  });
}

/** A name used in the scope, whatever its case. Refused with a message, not by the database. */
export class TemplateNameTakenError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

async function assertNameFree(
  tx: Transaction,
  organizationId: string,
  target: TemplateTarget,
  name: string,
  exceptId?: string,
) {
  const [taken] = await tx
    .select({ id: templates.id })
    .from(templates)
    .where(
      and(
        scopeFilter(organizationId, target),
        sql`lower(${templates.name}) = lower(${name})`,
        exceptId ? sql`${templates.id} <> ${exceptId}` : undefined,
      ),
    );
  if (taken) throw new TemplateNameTakenError();
}

/** Saves the editor's changes. Pages made from it don't change (11.3). */
export async function updateTemplate(
  database: Database,
  actor: Actor | null,
  input: { templateId: string; version: number; name: string; description: string; content: PageContent },
): Promise<{ version: number }> {
  return withTransaction(database, async (tx) => {
    const { user, template, sbuId } = await requireManagedTemplate(tx, actor, input.templateId, {
      lock: true,
    });
    const target = targetOf(template);
    await assertNameFree(tx, user.organizationId, target, input.name, template.id);
    await updateVersioned(
      tx,
      templates,
      { id: template.id, expectedVersion: input.version },
      {
        name: input.name,
        description: input.description,
        content: assertTemplateContent(parseContent(input.content)),
        schemaVersion: SCHEMA_VERSION,
        updatedByUserId: user.id,
      },
    );
    await auditTemplate(tx, actor!, user, { type: "template", id: template.id }, sbuId, "templates.updated", {
      scope: target.scope,
    });
    return { version: input.version + 1 };
  });
}

export async function deleteTemplate(
  database: Database,
  actor: Actor | null,
  input: { templateId: string; version: number },
): Promise<TemplateTarget> {
  return withTransaction(database, async (tx) => {
    const { user, template, sbuId } = await requireManagedTemplate(tx, actor, input.templateId, {
      lock: true,
    });
    if (template.version !== input.version) throw new AppError("conflict");
    await tx.delete(templates).where(eq(templates.id, template.id));
    const target = targetOf(template);
    await auditTemplate(tx, actor!, user, { type: "template", id: template.id }, sbuId, "templates.deleted", {
      scope: target.scope,
    });
    return target;
  });
}

/** Organization admins hide starter templates they don't want offered (D18). */
export async function setStarterHidden(
  database: Database,
  actor: Actor | null,
  input: { key: StarterKey; hidden: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "templates.manage");
    if (!isStarterKey(input.key)) throw new AppError("validation_failed");
    const [row] = await tx
      .select({ hidden: organizations.hiddenStarterTemplates })
      .from(organizations)
      .where(eq(organizations.id, user.organizationId))
      .for("update");
    const before = new Set(row.hidden);
    if (before.has(input.key) === input.hidden) return;
    const after = STARTER_KEYS.filter((key) => (key === input.key ? input.hidden : before.has(key)));
    // Saved apart from the other settings, so it doesn't make their form out of date.
    await tx
      .update(organizations)
      .set({ hiddenStarterTemplates: after })
      .where(eq(organizations.id, user.organizationId));
    await auditTemplate(
      tx,
      actor!,
      user,
      { type: "organization", id: user.organizationId },
      null,
      input.hidden ? "templates.starter-hidden" : "templates.starter-shown",
      { starter: input.key },
    );
  });
}

export type TemplateChoice = { kind: "template"; id: string } | { kind: "starter"; key: StarterKey };

export type OfferedTemplate = {
  choice: string;
  name: string;
  description: string;
  group: "space" | "sbu" | "organization" | "starter";
};

/** What New page offers in a space (D15, D19). Blank isn't listed: it is always first. */
export async function listTemplatesForSpace(
  database: Database,
  actor: Actor | null,
  spaceId: string,
): Promise<OfferedTemplate[]> {
  return withTransaction(database, async (tx) => {
    const { user, usable } = await requireTemplateUse(tx, actor, spaceId);
    const rows = await tx
      .select({ id: templates.id, name: templates.name, description: templates.description, scope: templates.scope })
      .from(templates)
      .where(usable)
      .orderBy(asc(sql`lower(${templates.name})`), asc(templates.id));
    const order = { space: 0, sbu: 1, organization: 2 } as const;
    const own = rows
      .sort((a, b) => order[a.scope] - order[b.scope])
      .map(
        (row): OfferedTemplate => ({
          choice: `template:${row.id}`,
          name: row.name,
          description: row.description,
          group: row.scope,
        }),
      );
    const hidden = await hiddenStarters(tx, user.organizationId);
    const starters = STARTER_KEYS.filter((key) => !hidden.includes(key)).map(
      (key): OfferedTemplate => ({
        choice: `starter:${key}`,
        name: STARTERS[key].name,
        description: STARTERS[key].description,
        group: "starter",
      }),
    );
    return [...own, ...starters];
  });
}

/** Reads a choice from a form: "template:<id>" or "starter:<key>". Anything else is blank. */
export function parseTemplateChoice(value: string): TemplateChoice | undefined {
  const [kind, rest] = value.split(":", 2);
  if (kind === "starter" && isStarterKey(rest)) return { kind: "starter", key: rest };
  if (kind === "template" && /^[0-9a-f-]{36}$/.test(rest ?? "")) return { kind: "template", id: rest };
  if (value !== "") throw new AppError("validation_failed");
  return undefined;
}

/**
 * The content a new page starts with, for someone allowed to make a page in the space. A template
 * from another space or SBU is not found (D15). Part of the create command.
 */
export async function templateContentFor(
  tx: Transaction,
  actor: Actor | null,
  spaceId: string,
  choice: TemplateChoice,
): Promise<PageContent> {
  const { user, usable } = await requireTemplateUse(tx, actor, spaceId);
  if (choice.kind === "starter") {
    if ((await hiddenStarters(tx, user.organizationId)).includes(choice.key)) {
      throw new AppError("not_found");
    }
    return STARTERS[choice.key].content;
  }
  const [row] = await tx
    .select({ content: templates.content, schemaVersion: templates.schemaVersion })
    .from(templates)
    .where(and(eq(templates.id, choice.id), usable));
  if (!row) throw new AppError("not_found");
  return readContent(row.content, row.schemaVersion);
}
