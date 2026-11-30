import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as auditLog from "@/modules/auditing/audit-log";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import * as retention from "@/modules/organization/retention";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser, enableTwoStep, setRequireTwoStep } from "../../helpers/accounts";
import { getTestOrganizationId } from "../../helpers/organization";
import { makePage, restrict } from "../../helpers/pages";
import { createPersonalSpaceRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

// 13.7, Phase 17 C2, D1: who may read which audit events, and which names they see.

const db = () => getDatabase();
const who = [
  "anonymous",
  "user",
  "SBU admin",
  "other SBU's admin",
  "organization admin",
  "admin who must set up two-step",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";

const actors = {} as Record<Who, Actor | null>;
let sbuId: string;
let otherSbuId: string;
let spaceId: string;
let openPageId: string;
let restrictedPageId: string;
let restrictedTitle: string;
let personalPageId: string;

const sbuScope = () => ({ type: "sbu" as const, sbuId });
const organization = { type: "organization" as const };

const operations: Record<string, { allowed: Who[]; run: (actor: Actor | null) => Promise<unknown> }> = {
  "listAuditEvents, organization": {
    allowed: ["organization admin"],
    run: (actor) => auditLog.listAuditEvents(db(), actor, { scope: organization, filter: {} }),
  },
  "listAuditEvents, SBU": {
    allowed: ["SBU admin"],
    run: (actor) => auditLog.listAuditEvents(db(), actor, { scope: sbuScope(), filter: {} }),
  },
  "exportAuditEvents, organization": {
    allowed: ["organization admin"],
    run: (actor) => auditLog.exportAuditEvents(db(), actor, { scope: organization, filter: {} }),
  },
  "exportAuditEvents, SBU": {
    allowed: ["SBU admin"],
    run: (actor) => auditLog.exportAuditEvents(db(), actor, { scope: sbuScope(), filter: {} }),
  },
  // Anyone signed in may know where their own links go, and how long trash is kept.
  getAuditAccess: {
    allowed: ["user", "SBU admin", "other SBU's admin", "organization admin"],
    run: (actor) => auditLog.getAuditAccess(db(), actor),
  },
  getTrashDays: {
    allowed: ["user", "SBU admin", "other SBU's admin", "organization admin"],
    run: (actor) => retention.getTrashDays(db(), actor),
  },
};

// Pure helpers, given no actor.
const notProtected = ["pastTrashPeriod", "retentionPeriods"];

beforeAll(async () => {
  const sbuAdminUser = await createUser();
  const otherAdminUser = await createUser();
  const orgAdminUser = await createUser({ admin: true });
  await enableTwoStep(orgAdminUser);
  const plainUser = await createUser();
  await enableTwoStep(plainUser);
  await enableTwoStep(sbuAdminUser);
  await enableTwoStep(otherAdminUser);
  const editorUser = await createUser();

  sbuId = (await createSbuRow([], [sbuAdminUser])).id;
  otherSbuId = (await createSbuRow([], [otherAdminUser])).id;
  spaceId = (await createSpaceRow(sbuId)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit");
  const editor = await actorFor(editorUser);
  openPageId = (await makePage(editor, spaceId, { title: `Open ${randomUUID()}` })).id;
  restrictedTitle = `Secret ${randomUUID()}`;
  const restricted = await makePage(editor, spaceId, { title: restrictedTitle });
  restrictedPageId = restricted.id;
  await restrict(restricted, "view", [{ userId: editorUser.id }]);
  const personal = await createPersonalSpaceRow(editorUser);
  personalPageId = (await makePage(editor, personal.id, { title: "Personal" })).id;
  // An event in the other SBU.
  await withTransaction(db(), (tx) =>
    writeAuditEvent(tx, {
      organizationId: editorUser.organizationId,
      event: "sbus.renamed",
      actor: { type: "system" },
      target: { type: "sbu", id: otherSbuId },
      details: {},
      sbuId: otherSbuId,
    }),
  );

  actors.anonymous = null;
  actors.user = await actorFor(plainUser);
  actors["SBU admin"] = await actorFor(sbuAdminUser);
  actors["other SBU's admin"] = await actorFor(otherAdminUser);
  actors["organization admin"] = await actorFor(orgAdminUser);
  actors["admin who must set up two-step"] = await actorFor(await createUser({ admin: true }));
  await setRequireTwoStep(true);
});
afterAll(() => setRequireTwoStep(false));

it("covers every exported operation", () => {
  const exported = [auditLog, retention].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const names = [...new Set(Object.keys(operations).map((name) => name.split(",")[0]))];
  expect([...names, ...notProtected].sort()).toEqual(exported.sort());
});

describe.each(who)("%s", (person) => {
  it.each(Object.keys(operations))("%s", async (name) => {
    const { allowed, run } = operations[name];
    let result: Result = "allowed";
    try {
      await run(actors[person]);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (["unauthenticated", "forbidden", "not_found"].includes(error.code)) result = error.code as Result;
    }
    const refusal = person === "anonymous" ? "unauthenticated" : "forbidden";
    expect(result).toBe(allowed.includes(person) ? "allowed" : refusal);
  });
});

describe("what each admin sees", () => {
  const entries = async (actor: Actor | null, scope: auditLog.AuditScope, targetId: string) =>
    (await auditLog.listAuditEvents(db(), actor, { scope, filter: { targetId } })).entries;

  it("an SBU admin sees their SBU's events, never another SBU's or a personal space's", async () => {
    const admin = actors["SBU admin"];
    expect(await entries(admin, sbuScope(), openPageId)).not.toHaveLength(0);
    const all = (await auditLog.listAuditEvents(db(), admin, { scope: sbuScope(), filter: {} })).entries;
    expect(all.some((entry) => entry.target.id === otherSbuId)).toBe(false);
    expect(await entries(admin, sbuScope(), personalPageId)).toHaveLength(0);
    await expect(
      auditLog.listAuditEvents(db(), admin, { scope: { type: "sbu", sbuId: otherSbuId }, filter: {} }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("an organization admin sees every event, personal spaces' too", async () => {
    const admin = actors["organization admin"];
    expect(await entries(admin, organization, personalPageId)).not.toHaveLength(0);
    expect(await entries(admin, organization, otherSbuId)).not.toHaveLength(0);
  });

  it.each(["organization admin", "SBU admin"] as const)(
    "a restricted page's title is hidden from the %s, in the list and the export (C2)",
    async (person) => {
      const actor = actors[person];
      const scope = person === "SBU admin" ? sbuScope() : organization;
      const found = await entries(actor, scope, restrictedPageId);
      expect(found).not.toHaveLength(0);
      expect(found.every((entry) => entry.target.label === "A page you can't open")).toBe(true);
      expect(JSON.stringify(found)).not.toContain(restrictedTitle);
      const { csv } = await auditLog.exportAuditEvents(db(), actor, { scope, filter: { targetId: restrictedPageId } });
      expect(csv).toContain("A page you can't open");
      expect(csv).not.toContain(restrictedTitle);
    },
  );

  it("a page nobody can open any more and a missing page get the same label", async () => {
    const admin = actors["organization admin"];
    const missing = randomUUID();
    const organizationId = await getTestOrganizationId();
    await withTransaction(db(), (tx) =>
      writeAuditEvent(tx, {
        organizationId,
        event: "pages.purged",
        actor: { type: "system" },
        target: { type: "page", id: missing },
        details: {},
      }),
    );
    const [gone] = await entries(admin, organization, missing);
    const [hidden] = await entries(admin, organization, restrictedPageId);
    expect(gone.target.label).toBe(hidden.target.label);
  });

  it("the export is audited with its row count and which filters were set, never their values", async () => {
    const admin = actors["organization admin"];
    const { rows } = await auditLog.exportAuditEvents(db(), admin, {
      scope: organization,
      filter: { targetId: openPageId, from: "2026-01-01" },
    });
    const [audit] = await db()
      .select()
      .from(auditEvents)
      .orderBy(auditEvents.occurredAt)
      .then((all) => all.filter((row) => row.event === "auditing.exported").slice(-1));
    expect(audit.details).toEqual({ rows, filters: ["from", "target"], scope: "organization" });
    expect(JSON.stringify(audit.details)).not.toContain(openPageId);
  });
});
