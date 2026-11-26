import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let sam: Page;
let mia: Page;
let otto: Page;
let plansUrl: string;

async function newPage(browser: Browser) {
  return (await browser.newContext()).newPage();
}

async function acceptAndSignIn(browser: Browser, link: string, email: string) {
  const page = await newPage(browser);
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

async function openSbu(page: Page, name: string) {
  await page.goto("/sbus");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

async function invite(page: Page, sbu: string, name: string, email: string) {
  await openSbu(page, sbu);
  const form = page.locator("form", { has: page.getByRole("button", { name: "Add or invite" }) });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByRole("button", { name: "Add or invite" }).click();
  return page.getByLabel("Link", { exact: true }).inputValue();
}

async function expectHidden(page: Page, url: string) {
  expect((await page.goto(url))!.status()).toBe(404);
}

test.beforeAll(async ({ browser }) => {
  // The accounts tests run first in this database, so the admin may need recovering.
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run(
    "src/cli/create-admin.ts",
    "--email",
    "olga@example.com",
    "--name",
    "Olga Admin",
  );
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "olga@example.com");
});

test("an organization admin creates SBUs and appoints an SBU admin", async ({ browser }) => {
  for (const name of ["Alpha", "Beta"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  const link = await invite(admin, "Alpha", "Sam Lead", "sam@example.com");
  sam = await acceptAndSignIn(browser, link, "sam@example.com");
  await openSbu(admin, "Alpha");
  await admin
    .getByRole("listitem", { name: "Sam Lead" })
    .getByRole("button", { name: "Make SBU administrator" })
    .click();
  await expect(admin.getByText("(sam@example.com), admin, active")).toBeVisible();
});

test("an SBU admin invites a member and creates a space they can open", async ({ browser }) => {
  const link = await invite(sam, "Alpha", "Mia Member", "mia@example.com");
  mia = await acceptAndSignIn(browser, link, "mia@example.com");

  await openSbu(sam, "Alpha");
  await sam.getByLabel("Space name").fill("Plans");
  await sam.getByRole("button", { name: "Create space" }).click();
  await sam.getByRole("link", { name: "Plans" }).click();
  await expect(sam.getByRole("heading", { name: "Plans" })).toBeVisible();
  plansUrl = new URL(sam.url()).pathname;

  await mia.goto("/spaces");
  await mia.getByRole("link", { name: "Plans" }).click();
  await expect(mia.getByRole("heading", { name: "Plans" })).toBeVisible();
  await expect(mia.getByRole("link", { name: "Settings and access" })).toHaveCount(0);
  await expectHidden(mia, `${plansUrl}/settings`);
});

test("an organization admin sees no space without access", async () => {
  await admin.goto("/spaces");
  await expect(admin.getByRole("link", { name: "Plans" })).toHaveCount(0);
  await openSbu(admin, "Alpha");
  await expect(admin.getByRole("link", { name: "Plans" })).toHaveCount(0);
  await expectHidden(admin, plansUrl);
});

test("another SBU sees the space only after sharing", async ({ browser }) => {
  const link = await invite(admin, "Beta", "Otto Other", "otto@example.com");
  otto = await acceptAndSignIn(browser, link, "otto@example.com");
  await expectHidden(otto, plansUrl);

  await sam.goto(`${plansUrl}/settings`);
  await sam.getByRole("button", { name: "Give access to Beta" }).click();
  await expect(sam.getByRole("listitem", { name: "Access: Beta", exact: true })).toBeVisible();
  await otto.goto(plansUrl);
  await expect(otto.getByRole("heading", { name: "Plans" })).toBeVisible();

  await sam
    .getByRole("listitem", { name: "Access: Beta", exact: true })
    .getByRole("button", { name: "Remove access" })
    .click();
  await expect(sam.getByRole("listitem", { name: "Access: Beta", exact: true })).toHaveCount(0);
  await expectHidden(otto, plansUrl);
});

test("a company-wide space is readable by everyone", async () => {
  await sam.goto(`${plansUrl}/settings`);
  await sam.getByRole("button", { name: "Give access to Everyone" }).click();
  await expect(sam.getByRole("listitem", { name: "Access: Everyone", exact: true })).toBeVisible();
  await otto.goto("/spaces");
  await expect(otto.getByRole("heading", { name: "Company-wide" })).toBeVisible();
  await sam
    .getByRole("listitem", { name: "Access: Everyone", exact: true })
    .getByRole("button", { name: "Remove access" })
    .click();
  await expect(sam.getByRole("listitem", { name: "Access: Everyone", exact: true })).toHaveCount(0);
});

test("a personal space is private until shared with a person", async () => {
  await mia.goto("/spaces");
  await mia.getByRole("link", { name: "Mia Member (personal space)" }).click();
  await expect(mia.getByRole("heading", { name: /Mia Member/ })).toBeVisible();
  const url = new URL(mia.url()).pathname;
  await expectHidden(otto, url);

  await mia.goto(`${url}/settings`);
  await mia.getByLabel("Find a person by name or email").fill("otto");
  await mia.getByRole("button", { name: "Find", exact: true }).click();
  const give = mia.getByRole("listitem", { name: /Give access: Otto Other/ });
  await expect(give.getByLabel("Administer")).toHaveCount(0);
  await give.getByLabel("Comment").check();
  await give.getByRole("button", { name: /Give access/ }).click();
  await expect(mia.getByRole("listitem", { name: "Access: Otto Other", exact: true })).toContainText("View, Comment");
  await otto.goto(url);
  await expect(otto.getByRole("heading", { name: /Mia Member/ })).toBeVisible();
});

test("removing someone from an SBU ends their access at once", async () => {
  await mia.goto(plansUrl);
  await expect(mia.getByRole("heading", { name: "Plans" })).toBeVisible();
  // A direct grant, which leaving the SBU doesn't end.
  await openSbu(sam, "Alpha");
  await sam.getByLabel("Space name").fill("Ideas");
  await sam.getByRole("button", { name: "Create space" }).click();
  await sam.getByRole("link", { name: "Ideas" }).click();
  await sam.getByRole("link", { name: "Settings and access" }).click();
  await sam.getByLabel("Find a person by name or email").fill("mia@");
  await sam.getByRole("button", { name: "Find", exact: true }).click();
  await sam.getByRole("button", { name: /Give access to Mia Member/ }).click();
  await expect(sam.getByRole("listitem", { name: "Access: Mia Member", exact: true })).toBeVisible();

  await openSbu(sam, "Alpha");
  await sam
    .getByRole("listitem", { name: "Mia Member" })
    .getByRole("link", { name: "Review or remove" })
    .click();
  await sam.getByRole("button", { name: "Remove from SBU" }).click();
  await expect(sam.getByText("Removed from the SBU.")).toBeVisible();
  await expect(sam.getByText(/View, direct/)).toBeVisible();
  await expectHidden(mia, plansUrl);

  await sam.getByRole("link", { name: "Ideas" }).click();
  const direct = sam.getByRole("listitem", { name: "Access: Mia Member", exact: true });
  await direct.getByRole("button", { name: "Remove access" }).click();
  await expect(direct).toHaveCount(0);
  await openSbu(sam, "Alpha");
  await expect(sam.getByRole("listitem", { name: "Mia Member" })).toHaveCount(0);
});

test("people who aren't admins can't reach admin pages", async () => {
  for (const path of ["/admin/groups", "/admin/users", `/groups/${crypto.randomUUID()}`]) {
    await expectHidden(mia, path);
  }
  await openSbu(mia, "Alpha");
  for (const title of ["Members", "Groups", "Settings"]) {
    await expect(mia.getByRole("heading", { name: title })).toHaveCount(0);
  }
});

test("an organization admin manages a group used for access", async () => {
  await admin.goto("/admin/groups");
  await admin.getByLabel("Group name").fill("Reviewers");
  await admin.getByRole("button", { name: "Create group" }).click();
  await admin.getByRole("link", { name: /Reviewers/ }).click();
  await admin.getByLabel("Find a person by name or email").fill("otto@");
  await admin.getByRole("button", { name: "Find", exact: true }).click();
  await admin.getByRole("button", { name: "Add Otto Other" }).click();
  await expect(admin.getByRole("listitem", { name: "Otto Other" })).toBeVisible();

  await sam.goto(`${plansUrl}/settings`);
  await sam.getByRole("button", { name: "Give access to Reviewers (group)" }).click();
  await expect(sam.getByRole("listitem", { name: "Access: Reviewers", exact: true })).toBeVisible();
  await otto.goto(plansUrl);
  await expect(otto.getByRole("heading", { name: "Plans" })).toBeVisible();

  await admin.reload();
  await expect(admin.getByText("ends access to 1 spaces")).toBeVisible();
  await admin.getByRole("button", { name: "Delete group" }).click();
  await expect(admin.getByText("Group deleted.")).toBeVisible();
  await expectHidden(otto, plansUrl);
});
