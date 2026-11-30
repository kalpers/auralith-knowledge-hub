import { performance } from "node:perf_hooks";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { loadLocalEnv } from "../../src/config/tooling-env";
import * as schema from "../../src/db/schema";
import { listAuditEvents, type AuditScope } from "../../src/modules/auditing/audit-log";
import type { AuditFilter } from "../../src/modules/auditing/audit-rules";
import { ensureOrganization } from "../../src/modules/organization/ensure-organization";
import { prepareTestDatabase, siblingTestDatabase } from "./test-database";

/**
 * Phase 17 D6: times the audit viewer's filters on 1,000,000 generated events, in a database of its
 * own beside the test database. Run with `npx tsx tests/helpers/measure-audit.ts` in PowerShell.
 */
async function main() {
  loadLocalEnv();
  const urls = siblingTestDatabase("audit_load");
  await prepareTestDatabase(urls);
  const owner = postgres(urls.ownerUrl, { max: 1, onnotice: () => {} });
  const runtime = postgres(urls.runtimeUrl, { max: 2, onnotice: () => {} });
  const database = drizzle(runtime, { schema });
  await ensureOrganization(database);
  const [{ id: organizationId }] = await owner<{ id: string }[]>`select id from organizations`;
  const personIds = (
    await owner<{ id: string }[]>`
      insert into users (organization_id, email, name, status, password_hash)
      select ${organizationId}, 'person' || g || '@example.com', 'Person ' || g, 'active', 'not-a-real-hash'
      from generate_series(1, 100) g returning id`
  ).map((row) => row.id);
  const adminId = personIds[0];
  await owner`insert into organization_role_assignments (organization_id, user_id, role) values (${organizationId}, ${adminId}, 'admin')`;
  const [{ id: sessionId }] = await owner<{ id: string }[]>`
    insert into user_sessions (organization_id, user_id, token_hash, expires_at)
    values (${organizationId}, ${adminId}, md5(random()::text), now() + interval '1 day') returning id`;
  const actor = { userId: adminId, sessionId, requestId: crypto.randomUUID() };
  const sbuIds = (
    await owner<{ id: string }[]>`
      insert into sbus (organization_id, name)
      select ${organizationId}, 'SBU ' || g from generate_series(1, 5) g returning id`
  ).map((row) => row.id);
  const events = ["auth.signed-in", "pages.published", "pages.created", "files.added", "sbus.member-added", "spaces.access-changed", "users.name-changed"];

  const started = performance.now();
  // 1,000,000 events over a year, from 100 people, about 20,000 targets, in 5 SBUs or none.
  await owner`
    insert into audit_events (organization_id, event, actor_type, actor_user_id, sbu_id, target_type, target_id, details, occurred_at)
    select ${organizationId}::uuid,
      (${events}::text[])[1 + (g % ${events.length})],
      'user',
      (${personIds}::uuid[])[1 + (g % ${personIds.length})],
      case when g % 6 = 0 then null else (${sbuIds}::uuid[])[1 + (g % 5)] end,
      'page',
      md5('target' || (g % 20000))::uuid,
      case when g % 10 = 0 then jsonb_build_object('userId', (${personIds}::uuid[])[1 + ((g / 7) % ${personIds.length})]) else '{}'::jsonb end,
      now() - make_interval(secs => (g * 31.5)::int)
    from generate_series(1, 1000000) g`;
  await owner`analyze audit_events`;
  process.stdout.write(`Inserted 1,000,000 events in ${Math.round(performance.now() - started)} ms\n`);

  const someTarget = (await owner<{ id: string }[]>`select md5('target42')::uuid::text as id`)[0].id;
  const cases: [string, AuditScope, AuditFilter][] = [
    ["newest, no filter", { type: "organization" }, {}],
    ["one month", { type: "organization" }, { from: dayAgo(200), to: dayAgo(170) }],
    ["kind: pages", { type: "organization" }, { kind: "pages" }],
    ["one person", { type: "organization" }, { actorUserId: personIds[3] }],
    ["one item", { type: "organization" }, { targetId: someTarget }],
    ["one person named in details", { type: "organization" }, { targetId: personIds[5] }],
    ["SBU filter", { type: "organization" }, { sbuId: sbuIds[2] }],
    ["SBU admin's own log", { type: "sbu", sbuId: sbuIds[2] }, {}],
    ["kind and month together", { type: "organization" }, { kind: "sign-in", from: dayAgo(100), to: dayAgo(70) }],
  ];
  // The SBU admin's view needs an SBU admin.
  await owner`insert into sbu_memberships (organization_id, sbu_id, user_id, role) values (${organizationId}, ${sbuIds[2]}, ${adminId}, 'admin')`;
  for (const [name, scope, filter] of cases) {
    const times: number[] = [];
    let count = 0;
    for (let i = 0; i < 7; i++) {
      const start = performance.now();
      count = (await listAuditEvents(database, actor, { scope, filter })).entries.length;
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    process.stdout.write(`${name}: median ${Math.round(times[3])} ms, slowest ${Math.round(times[6])} ms (${count} rows)\n`);
  }
  await owner.end();
  await runtime.end();
}

function dayAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
