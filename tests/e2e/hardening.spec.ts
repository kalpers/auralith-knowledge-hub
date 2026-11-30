import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

// Phase 17: the audit viewer (13.7), the trash setting, and security headers.

const PASSWORD = "correct horse battery";
const SAM = "sam.sbu@example.com";
const OLGA = "olga.org@example.com";

test.describe.configure({ mode: "serial", retries: 0 });

let sam: Page; // admin of one SBU only
let olga: Page; // organization admin only
let ids: { sbuId: string; spaceId: string; userId: string };

const run = (script: string, ...args: string[]) =>
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
    env: testWebProcessEnv("dev"),
    encoding: "utf8",
  });

async function firstAdmin(browser: Browser, email: string, name: string) {
  run("tests/helpers/reset-accounts.ts");
  const link = /http\S+/.exec(run("src/cli/create-admin.ts", "--email", email, "--name", name))![0];
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await page.goto(link);
  await page.getByLabel(/New password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Set password" }).click();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/^Signed in as/)).toBeVisible();
  return page;
}

test.beforeAll(async ({ browser }) => {
  sam = await firstAdmin(browser, SAM, "Sam Sbu");
  ids = JSON.parse(run("tests/helpers/sbu-admin.ts", SAM).trim());
  // Clearing the role leaves Sam an SBU admin only; Olga becomes the organization admin.
  olga = await firstAdmin(browser, OLGA, "Olga Org");
});

test("an SBU admin reads their SBU's audit log, and nothing more", async () => {
  await sam.goto(`/sbus/${ids.sbuId}`);
  await sam.getByLabel("SBU name").fill(`Audited ${ids.sbuId.slice(0, 8)}`);
  await sam.getByRole("button", { name: "Rename SBU" }).click();
  await expect(sam.getByText("Renamed.")).toBeVisible();

  await sam.goto(`/sbus/${ids.sbuId}`);
  await sam.getByRole("link", { name: "Audit log for this SBU" }).click();
  await expect(sam.getByRole("heading", { level: 1 })).toHaveText(/^Audit log: Audited/);
  const row = sam.getByRole("row", { name: /SBU renamed/ });
  await expect(row).toBeVisible();
  await expect(row.getByRole("link", { name: "Sam Sbu" })).toBeVisible();
  // Olga's sign-in has no SBU, so it isn't here.
  await expect(sam.getByRole("row", { name: /Olga Org/ })).toHaveCount(0);

  expect((await sam.goto("/admin/audit"))!.status()).toBe(404);
  await sam.goto("/");
  await sam.getByRole("button", { name: /^Your account/ }).click();
  await expect(sam.getByRole("link", { name: "Audit log" })).toHaveCount(0);
});

test("an organization admin filters the whole log and downloads it", async () => {
  await olga.goto("/");
  await olga.getByRole("button", { name: /^Your account/ }).click();
  await olga.getByRole("link", { name: "Audit log" }).click();
  await expect(olga.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
  await expect(olga.getByRole("row", { name: /SBU renamed/ }).first()).toBeVisible();
  await expect(olga.getByRole("row", { name: /Signed in.*Olga Org/ }).first()).toBeVisible();

  await olga.getByLabel("Kind of event").selectOption({ label: "Sign-in" });
  await olga.getByRole("button", { name: "Show" }).click();
  await expect(olga.getByRole("row", { name: /SBU renamed/ })).toHaveCount(0);
  // "By" comes before "About", which is her own account here.
  await olga.getByRole("row", { name: /Signed in/ }).first().getByRole("link", { name: "Olga Org" }).first().click();
  await expect(olga).toHaveURL(/actor=/);
  await expect(olga.getByText("Done by Olga Org")).toBeVisible();

  const download = olga.waitForEvent("download");
  await olga.getByRole("button", { name: "Download as CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync((await file.path())!, "utf8");
  expect(csv).toContain('"Time (UTC)","Event"');
  expect(csv).toContain('"Signed in"');
  expect(csv).not.toContain("SBU renamed");

  await olga.goto("/admin/audit?kind=organization");
  await expect(olga.getByRole("row", { name: /Audit log exported/ }).first()).toBeVisible();
});

test("trash is kept as long as the setting says", async () => {
  await olga.goto("/admin/settings");
  await olga.getByLabel(/Keep trash for/).fill("45");
  await olga.getByRole("button", { name: "Save", exact: true }).click();
  await expect(olga.getByText("Saved.")).toBeVisible();
  await olga.reload();
  await expect(olga.getByText("45 days, then deleted for good")).toBeVisible();

  await sam.goto(`/spaces/${ids.spaceId}/trash`);
  await expect(sam.getByText("deleted for good after 45 days")).toBeVisible();

  await olga.getByLabel(/Keep trash for/).fill("90");
  await olga.getByRole("button", { name: "Save", exact: true }).click();
  await expect(olga.getByText("Saved.")).toBeVisible();
});

test("every screen and download carries the security headers", async ({ browser }) => {
  const signedOut = await (await browser.newContext()).newPage();
  for (const [page, path] of [
    [olga, "/"],
    [olga, "/admin/audit"],
    [signedOut, "/sign-in"],
  ] as const) {
    const first = await page.request.get(path);
    const second = await page.request.get(path);
    const headers = first.headers();
    const policy = headers["content-security-policy"];
    expect(policy, path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("'unsafe-inline' 'nonce");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    // Over http, no HSTS.
    expect(headers["strict-transport-security"]).toBeUndefined();
    // A fresh nonce each time, and Next.js put it on its scripts.
    const nonce = /'nonce-([^']+)'/.exec(policy)![1];
    expect(/'nonce-([^']+)'/.exec(second.headers()["content-security-policy"])![1]).not.toBe(nonce);
    expect(await first.text()).toContain(`nonce="${nonce}"`);
  }

  const download = await olga.request.post("/api/audit/export", {
    headers: { origin: new URL(olga.url()).origin },
    form: { scope: "organization" },
  });
  expect(download.status()).toBe(200);
  expect(download.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox; frame-ancestors 'none'");
  expect(download.headers()["x-content-type-options"]).toBe("nosniff");
  expect(download.headers()["content-disposition"]).toMatch(/^attachment;/);
});
