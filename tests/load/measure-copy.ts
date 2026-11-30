import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { loadLocalEnv, postgresTool, switchToLoadDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { restoreBackup } from "../../src/infrastructure/backup/backup";
import { DiskStorage } from "../../src/infrastructure/files/disk-storage";
import { acceptSpaceCopy } from "../../src/workflows/copy-space";
import { actorFor } from "../helpers/accounts";
import { createEmptyTestDatabase, siblingTestDatabase } from "../helpers/test-database";
import { loadPaths, readLoadData } from "./load-data";
import { sbuAdmin } from "./load-plan";

/**
 * Phase 18 D13: restores the load data, then times SBU 1's admin accepting the waiting copy of the
 * 2,000-page space, with nothing else running. `npx tsx tests/load/measure-copy.ts`
 */
async function main() {
  loadLocalEnv();
  const data = readLoadData();
  const urls = siblingTestDatabase("load");
  const paths = loadPaths();
  const runFiles = path.join(paths.root, "run-files");
  switchToLoadDatabase({ ...urls, fileDirectory: runFiles });
  await createEmptyTestDatabase(urls.ownerUrl);
  rmSync(runFiles, { recursive: true, force: true });
  mkdirSync(runFiles, { recursive: true });
  await restoreBackup(
    { ownerUrl: urls.ownerUrl, runtimeUrl: urls.runtimeUrl, storage: new DiskStorage(runFiles), tools: { pgDump: postgresTool("pg_dump"), pgRestore: postgresTool("pg_restore") } },
    path.resolve(paths.backup),
  );
  const admin = data.people[sbuAdmin(1)];
  const organizationId = (await getDatabase().query.organizations.findFirst())!.id;
  const actor = await actorFor({ id: admin.id, organizationId });
  const started = performance.now();
  await acceptSpaceCopy(getDatabase(), actor, { requestId: data.copyRequestId, key: randomUUID() });
  process.stdout.write(`Copying the 2,000-page space took ${((performance.now() - started) / 1000).toFixed(1)} s\n`);
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : "Unknown error");
  process.exit(1);
});
