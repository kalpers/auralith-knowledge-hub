import { defineConfig, devices } from "@playwright/test";

import { isCi, loadLocalEnv, requireTestDatabaseUrl } from "./src/config/tooling-env";

loadLocalEnv();
// Fails before anything starts if the test database is missing or unsafe.
requireTestDatabaseUrl();

const mode = isCi() ? "start" : "dev";
const baseURL = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./tests/e2e",
  // Runs once the servers are up: under `next dev`, compiles the editor before the first test.
  globalSetup: "./tests/helpers/e2e-warm-up.ts",
  // Every file shares one database.
  workers: 1,
  // `next dev` compiles each page when it is first opened.
  timeout: isCi() ? 30_000 : 90_000,
  expect: { timeout: isCi() ? 5_000 : 15_000 },
  forbidOnly: isCi(),
  retries: isCi() ? 2 : 0,
  reporter: "list",
  use: { baseURL, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Started in order: the web server recreates the test database.
  webServer: [
    {
      // Locally `next dev`; CI tests the production build.
      command: `npx tsx tests/helpers/e2e-web-server.ts ${mode}`,
      url: `${baseURL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npx tsx tests/helpers/e2e-collaboration-server.ts ${mode}`,
      url: "http://127.0.0.1:3101/health",
      reuseExistingServer: false,
    },
  ],
});
