import { execFileSync } from "node:child_process";

import { chromium } from "@playwright/test";

import { isCi, testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";
const BASE_URL = "http://127.0.0.1:3100";

/**
 * Under `next dev`, opens the page editor once before the tests, so its first compile (about 14 s
 * on Windows) doesn't count against a test's wait (Phase 18 D17). The production build needs none.
 */
export default async function warmUp(): Promise<void> {
  if (isCi()) return;
  const made = JSON.parse(
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/helpers/many-editors.ts", "1"], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    }),
  ) as { url: string; people: { email: string }[] };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL: BASE_URL });
    page.setDefaultTimeout(180_000);
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(made.people[0].email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText(/^Signed in as/).waitFor();
    await page.goto(made.url);
    await page.goto(`${made.url}/edit`);
    await page.getByRole("textbox", { name: "Page text" }).waitFor();
  } finally {
    await browser.close();
  }
}
