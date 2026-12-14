import { z } from "zod";

import { STARTER_KEYS, TEMPLATE_SCOPES } from "@/modules/templates/starter-keys";
import { REMOVAL_REASONS } from "@/modules/versions/removal-reasons";

const none = z.strictObject({});
const person = z.strictObject({ userId: z.uuid() });
const permission = z.enum([
  "space.view",
  "space.comment",
  "space.edit",
  "space.delete",
  "space.export",
  "space.administer",
]);

/**
 * Every audit event and the details it may hold: IDs and small values only.
 * Never names, titles, page content, passwords, tokens or secrets.
 */
export const auditEventDefinitions = {
  "organization.created": none,
  "organization.name-changed": none,
  "organization.two-step-required": none,
  "organization.two-step-optional": none,
  "organization.file-limit-changed": z.strictObject({ megabytes: z.int() }),
  "organization.trash-days-changed": z.strictObject({ days: z.int() }),
  "organization.search-language-changed": z.strictObject({ language: z.enum(["english", "simple"]) }),
  "organization.embed-site-added": z.strictObject({ siteId: z.uuid() }),
  "organization.embed-site-removed": z.strictObject({ siteId: z.uuid() }),
  "organization.icon-pack-added": z.strictObject({ packId: z.uuid(), icons: z.int() }),
  "organization.icon-pack-renamed": z.strictObject({ packId: z.uuid() }),
  "organization.icon-pack-retired": z.strictObject({ packId: z.uuid() }),
  "organization.icon-pack-restored": z.strictObject({ packId: z.uuid() }),
  "organization.icon-pack-deleted": z.strictObject({ packId: z.uuid() }),
  "organization.admin-added": none,
  "organization.admin-removed": none,
  "auth.signed-in": z.strictObject({ twoStep: z.enum(["none", "code", "recovery-code"]) }),
  "auth.sign-in-failed": z.strictObject({ reason: z.enum(["password", "code"]) }),
  "auth.locked": none,
  "auth.unlocked": none,
  "auth.signed-out": none,
  "auth.sessions-ended": none,
  "auth.reset-requested": none,
  "auth.password-changed": none,
  "auth.password-reset": none,
  "auth.two-step-enabled": none,
  "auth.two-step-removed": none,
  "auth.recovery-codes-replaced": none,
  "users.invited": none,
  "users.invitation-accepted": none,
  "users.link-created": z.strictObject({
    purpose: z.enum(["invitation", "reset"]),
    delivery: z.enum(["email", "shown", "command"]),
  }),
  "users.name-changed": none,
  "users.email-changed": none,
  "users.deactivated": none,
  "users.reactivated": none,
  "users.anonymized": none,
  // Never the title or the photo itself (D21).
  "users.title-changed": none,
  "users.photo-changed": none,
  "users.title-removed": none,
  "users.photo-removed": none,
  "sbus.created": none,
  "sbus.renamed": none,
  "sbus.member-added": person,
  "sbus.member-removed": person,
  "sbus.admin-added": person,
  "sbus.admin-removed": person,
  "sbus.access-self-granted": z.strictObject({ role: z.enum(["member", "admin"]) }),
  "groups.created": none,
  "groups.renamed": none,
  "groups.deleted": none,
  "groups.member-added": person,
  "groups.member-removed": person,
  "groups.access-self-granted": none,
  "spaces.created": z.strictObject({ type: z.enum(["sbu", "personal"]) }),
  "spaces.updated": none,
  "spaces.archived": none,
  "spaces.reactivated": none,
  // Never a space's name (Phase 14 D27).
  "spaces.move-requested": z.strictObject({ spaceRequestId: z.uuid(), toSbuId: z.uuid() }),
  "spaces.move-approved": z.strictObject({ spaceRequestId: z.uuid() }),
  "spaces.move-declined": z.strictObject({ spaceRequestId: z.uuid() }),
  "spaces.move-cancelled": z.strictObject({ spaceRequestId: z.uuid() }),
  "spaces.moved": z.strictObject({
    spaceRequestId: z.uuid(),
    fromSbuId: z.uuid(),
    toSbuId: z.uuid(),
  }),
  "spaces.copy-requested": z.strictObject({ spaceRequestId: z.uuid(), toSbuId: z.uuid() }),
  "spaces.copy-accepted": z.strictObject({ spaceRequestId: z.uuid(), copySpaceId: z.uuid() }),
  "spaces.copy-declined": z.strictObject({ spaceRequestId: z.uuid() }),
  "spaces.copy-cancelled": z.strictObject({ spaceRequestId: z.uuid() }),
  "spaces.copied": z.strictObject({
    spaceRequestId: z.uuid(),
    fromSpaceId: z.uuid(),
    pages: z.int(),
  }),
  "spaces.deletion-started": z.strictObject({ type: z.enum(["sbu", "personal"]), pages: z.int() }),
  "spaces.deleted": none,
  // The template a page was made from, if any (Phase 12 D19). Never its name.
  "pages.created": z.strictObject({
    templateId: z.uuid().optional(),
    starter: z.enum(STARTER_KEYS).optional(),
  }),
  "templates.created": z.strictObject({
    scope: z.enum(TEMPLATE_SCOPES),
    from: z.enum(["blank", "starter", "page"]),
  }),
  "templates.updated": z.strictObject({ scope: z.enum(TEMPLATE_SCOPES) }),
  "templates.deleted": z.strictObject({ scope: z.enum(TEMPLATE_SCOPES) }),
  "templates.starter-hidden": z.strictObject({ starter: z.enum(STARTER_KEYS) }),
  "templates.starter-shown": z.strictObject({ starter: z.enum(STARTER_KEYS) }),
  "pages.published": z.strictObject({ number: z.int() }),
  "pages.draft-discarded": z.strictObject({ generation: z.int() }),
  "pages.draft-recovered": z.strictObject({ generation: z.int() }),
  "pages.version-restored": z.strictObject({ fromNumber: z.int(), number: z.int() }),
  "pages.versions-removed": z.strictObject({
    numbers: z.array(z.int()),
    reason: z.enum(REMOVAL_REASONS),
    discardedDraftsDeleted: z.boolean(),
  }),
  "pages.moved": z.strictObject({
    fromParentId: z.uuid().nullable(),
    toParentId: z.uuid().nullable(),
    // Only for a move to another space (Phase 14 D14).
    fromSpaceId: z.uuid().optional(),
    toSpaceId: z.uuid().optional(),
  }),
  "pages.copied": z.strictObject({ fromPageId: z.uuid() }),
  // Counts only, never titles or file names (Phase 15 D10, D19).
  "pages.exported": z.strictObject({
    format: z.enum(["markdown", "pdf"]),
    tree: z.boolean(),
    pages: z.int(),
    files: z.int(),
  }),
  // On the page imported under, or the space for its top level.
  "pages.imported": z.strictObject({
    spaceId: z.uuid(),
    pages: z.int(),
    files: z.int(),
    published: z.boolean(),
  }),
  // Never the Outdated reason (D21).
  "pages.verified": z.strictObject({ validUntil: z.iso.date() }),
  "pages.marked-outdated": none,
  "pages.verification-cleared": none,
  "pages.owner-changed": z.strictObject({ fromUserId: z.uuid(), toUserId: z.uuid() }),
  "pages.trashed": none,
  "pages.restored": none,
  "pages.purged": none,
  "pages.restriction-set": z.strictObject({
    kind: z.enum(["view", "edit"]),
    userIds: z.array(z.uuid()),
    groupIds: z.array(z.uuid()),
  }),
  "pages.restriction-removed": z.strictObject({
    kind: z.enum(["view", "edit"]),
    source: z.enum(["own", "kept"]),
    byAdministrator: z.boolean(),
  }),
  "pages.access-requested": none,
  "pages.access-requested-for": person,
  "pages.access-request-dismissed": z.strictObject({ userId: z.uuid() }),
  "pages.comment-deleted": z.strictObject({ commentId: z.uuid(), authorUserId: z.uuid() }),
  "files.added": z.strictObject({ pageId: z.uuid() }),
  "files.copied": z.strictObject({ pageId: z.uuid(), fromFileId: z.uuid() }),
  "files.replaced": z.strictObject({ pageId: z.uuid(), number: z.int() }),
  "files.renamed": z.strictObject({ pageId: z.uuid() }),
  "files.trashed": z.strictObject({ pageId: z.uuid() }),
  "files.restored": z.strictObject({ pageId: z.uuid() }),
  "files.version-removed": z.strictObject({ pageId: z.uuid(), number: z.int() }),
  "files.purged": z.strictObject({ pageId: z.uuid() }),
  "files.refused-infected": none,
  // Which filters were set, never their values (Phase 17 D4).
  "auditing.exported": z.strictObject({
    rows: z.int(),
    filters: z.array(z.enum(["from", "to", "kind", "actor", "target", "sbu"])),
    scope: z.enum(["organization", "sbu"]),
  }),
  "spaces.access-changed": z.strictObject({
    principalType: z.enum(["user", "group", "sbu", "everyone"]),
    principalId: z.uuid().nullable(),
    before: z.array(permission),
    after: z.array(permission),
  }),
} as const;

export type AuditEventName = keyof typeof auditEventDefinitions;
export type AuditDetails<E extends AuditEventName> = z.infer<(typeof auditEventDefinitions)[E]>;

export function parseAuditDetails(event: string, details: unknown): Record<string, unknown> {
  if (!Object.hasOwn(auditEventDefinitions, event)) throw new Error("Unknown audit event");
  return auditEventDefinitions[event as AuditEventName].parse(details);
}
