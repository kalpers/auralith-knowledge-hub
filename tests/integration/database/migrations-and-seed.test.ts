import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";

import type { Database } from "@/db";
import * as schema from "@/db/schema";
import { ensureOrganization } from "@/modules/organization/ensure-organization";

import { migrateTestDatabase, prepareTestDatabase, siblingTestDatabase } from "../../helpers/test-database";

// A separate database, because the shared one's audit rows can't be removed.
const urls = siblingTestDatabase("seed");
let client: postgres.Sql;
let runtime: postgres.Sql;
let database: Database;

beforeAll(async () => {
  await prepareTestDatabase(urls);
  client = postgres(urls.ownerUrl, { max: 5, onnotice: () => {} });
  // The seed runs as the runtime role, as `npm run db:seed` does.
  runtime = postgres(urls.runtimeUrl, { max: 5, onnotice: () => {} });
  database = drizzle(runtime, { schema });
});

afterAll(async () => {
  await client?.end();
  await runtime?.end();
});

it("applies migrations to an empty database, and nothing the second time", async () => {
  const state = async () => ({
    applied: (await client`select hash from drizzle.__drizzle_migrations order by id`).map((r) => r.hash),
    tables: (
      await client`select table_name from information_schema.tables where table_schema = 'public' order by 1`
    ).map((row) => row.table_name),
  });

  const before = await state();
  expect(before.tables).toEqual([
    "access_requests",
    "account_links",
    "account_notices",
    "audit_events",
    "comment_threads",
    "comments",
    "discarded_drafts",
    "drawing_icon_packs",
    "drawing_icons",
    "embed_sites",
    "favorites",
    "file_versions",
    "files",
    "group_memberships",
    "groups",
    "idempotency_keys",
    "labels",
    "notification_preferences",
    "notifications",
    "organization_role_assignments",
    "organizations",
    "outbox_events",
    "page_drafts",
    "page_labels",
    "page_restriction_members",
    "page_restrictions",
    "page_slugs",
    "page_tasks",
    "page_versions",
    "pages",
    "reactions",
    "recent_items",
    "removed_page_versions",
    "sbu_memberships",
    "sbus",
    "search_entries",
    "space_grants",
    "space_requests",
    "spaces",
    "stored_objects",
    "templates",
    "two_step_credentials",
    "two_step_recovery_codes",
    "user_sessions",
    "users",
    "watches",
  ]);
  await migrateTestDatabase(urls.ownerUrl);
  expect(await state()).toEqual(before);
});

it("seeds one organization and one audit row, at once and again", async () => {
  const results = await Promise.all([ensureOrganization(database), ensureOrganization(database)]);
  expect(results.filter((result) => result.created)).toHaveLength(1);
  expect(await ensureOrganization(database)).toEqual({ created: false });

  const [organization, ...others] = await database.select().from(schema.organizations);
  expect(others).toHaveLength(0);
  const audit = await database.select().from(schema.auditEvents);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    organizationId: organization.id,
    event: "organization.created",
    actorType: "system",
    actorUserId: null,
    targetId: organization.id,
    details: {},
  });
});
