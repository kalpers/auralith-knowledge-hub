import { spawn } from "node:child_process";

import { loadLocalEnv, testWebProcessEnv } from "../../src/config/tooling-env";

/** Runs the collaboration process on the test database. The web server has recreated it already. */
loadLocalEnv();
const child = spawn(
  process.execPath,
  ["node_modules/tsx/dist/cli.mjs", "src/collaboration-server/main.ts"],
  { stdio: "inherit", env: testWebProcessEnv(process.argv[2] === "start" ? "start" : "dev") },
);
child.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill());
