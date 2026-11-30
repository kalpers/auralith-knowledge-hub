import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, files, organizations, pages } from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { enforceLimit, LIMITS, RateLimitedError, type LimitName } from "@/infrastructure/rate-limit/rate-limit";
import { limitRequest } from "@/http/rate-limits";
import { listAuditEvents } from "@/modules/auditing/audit-log";
import { decodeCursor } from "@/modules/auditing/audit-rules";
import { writeAuditEvents } from "@/modules/auditing/write-audit-event";
import { purgeOldFiles } from "@/modules/files/file-trash";
import { getSettings, updateSettings } from "@/modules/organization/settings";
import { purgeOldTrash } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { connect, startServer, stopAll } from "../../helpers/live";
import { getTestOrganizationId } from "../../helpers/organization";
import { makePage } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
let admin: Actor;
let editor: Actor;
let spaceId: string;

beforeAll(async () => {
  admin = await actorFor(await createUser({ admin: true }));
  const editorUser = await createUser();
  editor = await actorFor(editorUser);
  spaceId = (await createSpaceRow((await createSbuRow()).id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.delete");
});

describe("trash period (2.13, Phase 17 D8)", () => {
  const setTrashDays = async (trashDays: number) => {
    const current = await getSettings(db(), admin);
    await updateSettings(db(), admin, { ...current, trashDays, expectedVersion: current.version });
  };
  afterAll(() => setTrashDays(90));

  it("is a setting from 30 to 365 days, and changing it is audited", async () => {
    const organizationId = await getTestOrganizationId();
    await setTrashDays(30);
    expect((await getSettings(db(), admin)).trashDays).toBe(30);
    expect(await auditOf(organizationId)).toContain("organization.trash-days-changed");
    await expect(db().update(organizations).set({ trashDays: 29 })).rejects.toThrow();
    await expect(db().update(organizations).set({ trashDays: 366 })).rejects.toThrow();
  });

  it("decides when both pages and files are purged", async () => {
    const page = await makePage(editor, spaceId);
    const withFile = await makePage(editor, spaceId);
    const file = await upload(testDisk(), editor, withFile.id, "x");
    const daysAgo = (days: number) => sql`clock_timestamp() - make_interval(days => ${days})`;
    const trashed = (days: number) =>
      Promise.all([
        db().update(pages).set({ trashedAt: daysAgo(days), trashedByUserId: page.ownerUserId }).where(eq(pages.id, page.id)),
        db().update(files).set({ trashedAt: daysAgo(days), trashedByUserId: page.ownerUserId }).where(eq(files.id, file.fileId)),
      ]);
    const exists = async () => ({
      page: (await db().select().from(pages).where(eq(pages.id, page.id))).length,
      file: (await db().select().from(files).where(eq(files.id, file.fileId))).length,
    });

    await setTrashDays(90);
    await trashed(40);
    await purgeOldTrash(db());
    await purgeOldFiles(db());
    expect(await exists()).toEqual({ page: 1, file: 1 });

    await setTrashDays(30);
    await purgeOldTrash(db());
    await purgeOldFiles(db());
    expect(await exists()).toEqual({ page: 0, file: 0 });
  });
});

describe("audit log paging (Phase 17 D2)", () => {
  it("walks older and newer without skipping or repeating events in the same instant", async () => {
    const organizationId = await getTestOrganizationId();
    const targetId = randomUUID();
    // 120 events in one statement share one timestamp; only the ID orders them.
    await withTransaction(db(), (tx) =>
      writeAuditEvents(tx, {
        organizationId,
        event: "pages.trashed",
        actor: { type: "system" },
        targets: Array.from({ length: 120 }, () => ({ type: "page", id: targetId, details: {} })),
      }),
    );
    const list = (cursor?: ReturnType<typeof decodeCursor>) =>
      listAuditEvents(db(), admin, { scope: { type: "organization" }, filter: { targetId }, cursor });
    const screens = [await list()];
    while (screens.at(-1)!.older) screens.push(await list(decodeCursor(screens.at(-1)!.older, "older")));
    const pagesOf = screens.map((screen) => screen.entries.map((entry) => entry.id));
    expect(pagesOf.map((page) => page.length)).toEqual([50, 50, 20]);
    const seen = pagesOf.flat();
    expect(new Set(seen).size).toBe(120);
    const ids = await db().select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.targetId, targetId));
    expect(new Set(seen)).toEqual(new Set(ids.map((row) => row.id)));
    expect(screens[0].newer).toBeUndefined();

    // Back from the last screen to the one before it.
    const back = await list(decodeCursor(screens[2].newer, "newer"));
    expect(back.entries.map((entry) => entry.id)).toEqual(pagesOf[1]);
  });
});

describe("rate limits (Phase 17 D11)", () => {
  afterEach(() => vi.useRealTimers());

  const refused = (work: () => void) => {
    try {
      work();
      return false;
    } catch (error) {
      if (error instanceof RateLimitedError) return true;
      throw error;
    }
  };

  it.each(Object.keys(LIMITS) as LimitName[])("%s refuses past its limit, and allows again after its window", (name) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const rule = LIMITS[name];
    // A fresh person and address for each limit, so no counts carry over.
    const subject = { userId: randomUUID(), address: `2001:db8::${randomUUID().slice(0, 4)}` };
    for (let i = 0; i < rule.limit; i++) expect(refused(() => enforceLimit(name, subject))).toBe(false);
    expect(refused(() => enforceLimit(name, subject))).toBe(true);
    vi.advanceTimersByTime(rule.windowMs);
    expect(refused(() => enforceLimit(name, subject))).toBe(false);
  });

  it("counts a signed-in person's requests by person, whatever their address", () => {
    const actor = { userId: randomUUID(), sessionId: randomUUID(), requestId: randomUUID() };
    for (let i = 0; i < LIMITS.comment.limit; i++) {
      limitRequest(new Headers({ "x-forwarded-for": `203.0.113.${i % 200}` }), actor, { person: "comment" });
    }
    expect(refused(() => limitRequest(new Headers({ "x-forwarded-for": "203.0.113.250" }), actor, { person: "comment" }))).toBe(true);
    // Other actions still work, up to the general limit.
    expect(refused(() => limitRequest(new Headers(), actor))).toBe(false);
  });

  it("counts someone signed out by address, only where a limit is named", () => {
    const headers = new Headers({ "x-forwarded-for": "192.0.2.77" });
    for (let i = 0; i < 1000; i++) limitRequest(headers, null);
    for (let i = 0; i < LIMITS["account-links"].limit; i++) limitRequest(headers, null, { signedOut: "account-links" });
    expect(refused(() => limitRequest(headers, null, { signedOut: "account-links" }))).toBe(true);
  });

  describe("live editing connections", () => {
    afterAll(stopAll);

    it("refuses a person's 31st connection in a minute, and nobody else's", async () => {
      const editorUser = await createUser();
      const otherUser = await createUser();
      await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit");
      await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit");
      const [person, other] = [await actorFor(editorUser), await actorFor(otherUser)];
      const pageId = (await makePage(person, spaceId)).id;
      const server = await startServer();
      for (let i = 0; i < LIMITS["live-connection"].limit; i++) {
        const client = await connect(server, person, pageId);
        expect(await client.outcome()).toBe("synced");
        client.destroy();
      }
      expect(await (await connect(server, person, pageId)).outcome()).toBe("refused");
      expect(await (await connect(server, other, pageId)).outcome()).toBe("synced");
    }, 60_000);
  });
});
