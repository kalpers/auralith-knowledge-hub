import { readFileSync } from "node:fs";

import { and, eq, sql } from "drizzle-orm";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CollaborationServer } from "@/collaboration-server/server";
import { getDatabase } from "@/db";
import * as schema from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { endSessions } from "@/modules/auth/sessions";
import { deleteGroup } from "@/modules/groups/groups";
import { deactivateUser } from "@/modules/organization/users";
import { movePage } from "@/modules/pages/pages";
import { setRestriction } from "@/modules/pages/restrictions";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { ownerDb } from "../../helpers/owner-database";
import { actorFor, createUser, enableTwoStep, setRequireTwoStep } from "../../helpers/accounts";
import { connect, startServer, stopAll, type LiveClient } from "../../helpers/live";
import { draftRow, key, makePage, pageRow, restrict } from "../../helpers/pages";
import { createGroupRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const { groupMemberships, pageRestrictionMembers, sbuMemberships, spaceGrants, spaces, twoStepCredentials, userSessions, users } = schema;

type User = Awaited<ReturnType<typeof createUser>>;
let server: CollaborationServer;
let admin: Actor;
let adminUser: User;
let userUnderTest: User;
let spaceId: string;
let sbuId: string;
let pageId: string;
const delays: number[] = [];

beforeEach(async () => {
  [adminUser, userUnderTest] = [await createUser(), await createUser()];
  admin = await actorFor(adminUser);
  sbuId = (await createSbuRow([], [adminUser])).id;
  spaceId = (await createSpaceRow(sbuId)).id;
  pageId = (await makePage(admin, spaceId)).id;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await setRequireTwoStep(false);
  await stopAll();
});
afterAll(() => {
  const sorted = [...delays].sort((a, b) => a - b);
  console.log(`Disconnected ${Math.round(sorted[0])} to ${Math.round(sorted.at(-1)!)} ms after the change`);
});

const direct = () => grant(spaceId, { type: "user", id: userUnderTest.id }, "space.edit");
const open = async (actor: Actor) => (await connect(server, actor, pageId)).synced();

/** Both are editing. After the change, only the person it affects is closed, and edits nothing more. */
async function expectClosed(change: (actor: Actor) => Promise<unknown>, options: { everyone?: boolean } = {}) {
  server = await startServer();
  const actor = await actorFor(userUnderTest);
  const [client, bystander]: LiveClient[] = [await open(actor), await open(admin)];
  client.type("before");
  await client.sent();
  await vi.waitFor(() => expect(bystander.json).toContain("before"));

  await change(actor);
  const start = performance.now();
  await client.wasClosed();
  delays.push(performance.now() - start);

  client.type("after");
  if (options.everyone) {
    await bystander.wasClosed();
  } else {
    bystander.type("unseen");
    await bystander.sent();
    expect(bystander.closed).toBe(0);
    expect(bystander.json).not.toContain("after");
    expect(client.json).not.toContain("unseen");
  }
  await expect(open(actor)).rejects.toMatchObject({ name: "AppError" });
  await server.stop();
  expect(JSON.stringify((await draftRow(pageId)).content)).toContain("before");
  expect(JSON.stringify((await draftRow(pageId)).content)).not.toContain("after");
}

describe("an editor is disconnected at once when", () => {
  it("deactivated", async () => {
    await direct();
    const organizationAdmin = await actorFor(await createUser({ admin: true }));
    await expectClosed(() => deactivateUser(db(), organizationAdmin, userUnderTest.id));
  });

  it("their account's status changes", async () => {
    await direct();
    await expectClosed(() => db().update(users).set({ status: "deactivated" }).where(eq(users.id, userUnderTest.id)));
  });

  it("signed out", async () => {
    await direct();
    await expectClosed((actor) =>
      withTransaction(db(), (tx) => endSessions(tx, actor.userId, { onlySessionId: actor.sessionId })),
    );
  });

  it("two-step sign-in becomes required", async () => {
    await direct();
    await enableTwoStep((await db().select().from(users).where(eq(users.id, adminUser.id)))[0]);
    await expectClosed(() => setRequireTwoStep(true));
  });

  it("their two-step sign-in is removed while it is required", async () => {
    await direct();
    for (const { id } of [adminUser, userUnderTest]) {
      await enableTwoStep((await db().select().from(users).where(eq(users.id, id)))[0]);
    }
    await setRequireTwoStep(true);
    await expectClosed(() => db().delete(twoStepCredentials).where(eq(twoStepCredentials.userId, userUnderTest.id)));
  });

  it("removed from the SBU", async () => {
    await db().insert(sbuMemberships).values({ organizationId: adminUser.organizationId, sbuId, userId: userUnderTest.id, role: "member" });
    await grant(spaceId, { type: "sbu", id: sbuId }, "space.edit");
    await expectClosed(() => db().delete(sbuMemberships).where(and(eq(sbuMemberships.sbuId, sbuId), eq(sbuMemberships.userId, userUnderTest.id))));
  });

  it("no longer an SBU administrator", async () => {
    await db().insert(sbuMemberships).values({ organizationId: adminUser.organizationId, sbuId, userId: userUnderTest.id, role: "admin" });
    await expectClosed(() =>
      db().update(sbuMemberships).set({ role: "member" }).where(and(eq(sbuMemberships.sbuId, sbuId), eq(sbuMemberships.userId, userUnderTest.id))),
    );
  });

  it("removed from a group", async () => {
    const group = await createGroupRow(null, [userUnderTest]);
    await grant(spaceId, { type: "group", id: group.id }, "space.edit");
    await expectClosed(() => db().delete(groupMemberships).where(eq(groupMemberships.groupId, group.id)));
  });

  it("their group is deleted", async () => {
    const group = await createGroupRow(null, [userUnderTest]);
    await grant(spaceId, { type: "group", id: group.id }, "space.edit");
    const organizationAdmin = await actorFor(await createUser({ admin: true }));
    await expectClosed(() => deleteGroup(db(), organizationAdmin, group.id));
  });

  it("their group moves to an SBU they aren't in", async () => {
    const group = await createGroupRow(null, [userUnderTest]);
    await grant(spaceId, { type: "group", id: group.id }, "space.edit");
    await expectClosed(() => db().update(schema.groups).set({ sbuId }).where(eq(schema.groups.id, group.id)));
  });

  it("their access to the space is removed", async () => {
    await direct();
    await expectClosed(() => db().delete(spaceGrants).where(eq(spaceGrants.userId, userUnderTest.id)));
  });

  it("their access to the space is reduced to viewing", async () => {
    await direct();
    await expectClosed(() => db().update(spaceGrants).set({ permission: "space.view" }).where(eq(spaceGrants.userId, userUnderTest.id)));
  });

  it("the space is archived", async () => {
    await direct();
    await expectClosed(() => db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId)), { everyone: true });
  });

  it("the page is restricted from viewing", async () => {
    await direct();
    await expectClosed(async () =>
      setRestriction(db(), admin, {
        pageId,
        kind: "view",
        members: { userIds: [adminUser.id], groupIds: [] },
        expectedVersion: (await pageRow(pageId)).version,
      }),
    );
  });

  it("the page is restricted from editing", async () => {
    await direct();
    await expectClosed(async () =>
      setRestriction(db(), admin, {
        pageId,
        kind: "edit",
        members: { userIds: [adminUser.id], groupIds: [] },
        expectedVersion: (await pageRow(pageId)).version,
      }),
    );
  });

  it("removed from a restriction's list", async () => {
    await direct();
    const made = await restrict(await pageRow(pageId), "edit", [{ userId: adminUser.id }, { userId: userUnderTest.id }]);
    await expectClosed(() =>
      db().delete(pageRestrictionMembers).where(and(eq(pageRestrictionMembers.restrictionId, made.id), eq(pageRestrictionMembers.userId, userUnderTest.id))),
    );
  });

  it("the page moves below one they can't view", async () => {
    await direct();
    const parent = await makePage(admin, spaceId);
    await restrict(parent, "view", [{ userId: adminUser.id }]);
    await expectClosed(() =>
      movePage(db(), admin, { pageId, parentId: parent.id, beforePageId: null, confirmed: true, key: key() }),
    );
  });

  it("the page goes to the trash", async () => {
    await direct();
    await expectClosed(async () => trashPage(db(), admin, { pageId, expectedVersion: (await pageRow(pageId)).version }), { everyone: true });
  });

  it("the draft is replaced", async () => {
    await direct();
    server = await startServer();
    const client = await open(await actorFor(userUnderTest));
    await db().update(schema.pageDrafts).set({ generation: 2 }).where(eq(schema.pageDrafts.pageId, pageId));
    await client.wasClosed();
  });
});

describe("without a notice", () => {
  const silently = (work: () => Promise<unknown>) =>
    ownerDb().transaction(async (tx) => {
      // Triggers don't fire for this transaction's statements.
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.delete(spaceGrants).where(eq(spaceGrants.userId, userUnderTest.id));
      await work();
    });

  it("the regular recheck disconnects", async () => {
    await direct();
    server = await startServer({ recheckMs: 300 });
    const [client, bystander] = [await open(await actorFor(userUnderTest)), await open(admin)];
    await silently(async () => {});
    await client.wasClosed();
    expect(bystander.closed).toBe(0);
  });

  it("an expired session is disconnected", async () => {
    await direct();
    server = await startServer({ recheckMs: 300 });
    const actor = await actorFor(userUnderTest);
    const client = await open(actor);
    await db().execute(sql`update ${userSessions} set last_used_at = now() - interval '8 days' where id = ${actor.sessionId}`);
    await client.wasClosed();
  });

  it("losing the listening connection rechecks everyone", async () => {
    await direct();
    server = await startServer({ recheckMs: 60_000 });
    const client = await open(await actorFor(userUnderTest));
    await silently(async () => {});
    await db().execute(sql`select pg_terminate_backend(pid) from pg_stat_activity where query ilike 'listen%' and datname = current_database()`);
    await client.wasClosed();
    // And it listens again.
    await direct();
    const again = await open(await actorFor(userUnderTest));
    await db().delete(spaceGrants).where(eq(spaceGrants.userId, userUnderTest.id));
    await again.wasClosed();
  }, 20_000);
});

it("a check that fails disconnects", async () => {
  await direct();
  server = await startServer({ recheckMs: 300 });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const client = await open(await actorFor(userUnderTest));
  vi.spyOn(db(), "transaction").mockRejectedValue(new Error("down"));
  await client.wasClosed();
});

it("nothing is accepted between an access change and the recheck", async () => {
  await direct();
  server = await startServer();
  const client = await open(await actorFor(userUnderTest));
  const watcher = await open(admin);
  // Checks are slow, so edits arrive while they run.
  const real = db().transaction.bind(db());
  vi.spyOn(db(), "transaction").mockImplementation(async (...args: Parameters<typeof real>) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return real(...args) as never;
  });
  await db().delete(spaceGrants).where(eq(spaceGrants.userId, userUnderTest.id));
  await new Promise((resolve) => setTimeout(resolve, 100));
  client.type("slipped in");
  watcher.type("not for them");
  await client.wasClosed();
  await watcher.sent();
  expect(watcher.json).not.toContain("slipped in");
  expect(client.json).not.toContain("not for them");
});

it("every table that decides access has a trigger", async () => {
  const tables = Object.values(schema).filter((value) => is(value, PgTable)) as PgTable[];
  const names = new Map(Object.entries(schema).flatMap(([name, value]) => (is(value, PgTable) ? [[name, getTableName(value)]] : [])));
  const used = new Set<string>();
  for (const file of ["authorize", "page-access", "space-access"]) {
    const source = readFileSync(`src/modules/permissions/${file}.ts`, "utf8");
    for (const [name, table] of names) {
      if (new RegExp(`\\b${name}\\b(?!:)`).test(source.split('from "@/db/schema"')[0])) used.add(table);
    }
    for (const table of tables.map((item) => getTableName(item))) {
      if (new RegExp(`(from|join) ${table}\\b`).test(source)) used.add(table);
    }
  }
  // Organization roles give no access to content.
  used.delete("organization_role_assignments");
  expect(used.size).toBeGreaterThanOrEqual(12);
  const triggers = await db().execute<{ name: string }>(
    sql`select tgrelid::regclass::text as name from pg_trigger t join pg_proc p on p.oid = t.tgfoid where p.proname = 'notify_live_access'`,
  );
  const watched = new Set(triggers.map(({ name }) => name));
  expect([...used].filter((table) => !watched.has(table))).toEqual([]);
});
