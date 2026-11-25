import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

import { loadLocalEnv, requireTestDatabaseUrl, testWebProcessEnv } from "../../src/config/tooling-env";
import { recreateTestDatabase } from "./test-database";

async function main() {
  const mode = process.argv[2] === "start" ? "start" : "dev";
  loadLocalEnv();
  await recreateTestDatabase(requireTestDatabaseUrl());

  // Playwright kills `next dev`, which leaves a cache that makes the next run reload pages endlessly.
  if (mode === "dev") rmSync(".next/dev", { recursive: true, force: true });

  const child = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", mode, "-H", "127.0.0.1", "-p", "3100"],
    { stdio: "inherit", env: testWebProcessEnv(mode) },
  );
  child.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill());
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
