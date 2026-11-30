import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });
// Under `next dev`, each screen these tests open compiles the first time, which can take minutes.
test.setTimeout(240_000);

let admin: Page; // organization admin
let nora: Page; // North's admin
let seth: Page; // South's admin
let nell: Page; // North's member
let sid: Page; // South's member
let atlasUrl: string; // North's space
let harborUrl: string; // South's space

async function acceptAndSignIn(browser: Browser, link: string, email: string) {
  const page = await (await browser.newContext()).newPage();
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

async function invite(browser: Browser, sbu: string, name: string, email: string, makeAdmin = false) {
  await openSbu(admin, sbu);
  const form = admin.locator("form", { has: admin.getByRole("button", { name: "Add or invite" }) });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByRole("button", { name: "Add or invite" }).click();
  const link = await admin.getByLabel("Link", { exact: true }).inputValue();
  const page = await acceptAndSignIn(browser, link, email);
  if (makeAdmin) {
    await openSbu(admin, sbu);
    await admin.getByRole("listitem", { name }).getByRole("button", { name: "Make SBU administrator" }).click();
    await expect(admin.getByText(`(${email}), admin, active`)).toBeVisible();
  }
  return page;
}

async function createSpace(page: Page, sbu: string, name: string) {
  await openSbu(page, sbu);
  await page.getByLabel("Space name").fill(name);
  await page.getByRole("button", { name: "Create space" }).click();
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  return new URL(page.url()).pathname;
}

/** Creates a page in the space, or below the page that is open, and publishes it. */
async function createPage(page: Page, title: string, text: string) {
  await page.getByLabel("Page title").fill(title);
  await page.getByRole("button", { name: "Create page" }).click();
  // `next dev` compiles the editor the first time it opens.
  await expect(page.getByRole("heading", { name: "Edit page" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Page text" }).click();
  await page.keyboard.type(text);
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

async function expectNotFound(page: Page, url: string) {
  expect((await page.goto(url))!.status()).toBe(404);
}

const treeItem = (page: Page, title: string) =>
  page.getByRole("navigation", { name: "Pages" }).getByRole("listitem", { name: title, exact: true });

test.beforeAll(async ({ browser }) => {
  // Five invitations, sign-ins and two spaces through the screens take about 30 s on Windows.
  test.setTimeout(90_000);
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "mona@example.com", "--name", "Mona Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "mona@example.com");
  for (const name of ["North", "South"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  nora = await invite(browser, "North", "Nora Lead", "nora@example.com", true);
  seth = await invite(browser, "South", "Seth Lead", "seth@example.com", true);
  nell = await invite(browser, "North", "Nell Member", "nell@example.com");
  sid = await invite(browser, "South", "Sid Member", "sid@example.com");
  atlasUrl = await createSpace(nora, "North", "Atlas");
  harborUrl = await createSpace(seth, "South", "Harbor");

  // Nora may make pages in South's space too.
  await seth.goto(`${harborUrl}/settings`);
  await seth.getByLabel("Find a person by name or email").fill("nora@");
  await seth.getByRole("button", { name: "Find", exact: true }).click();
  const give = seth.getByRole("listitem", { name: /Give access: Nora Lead/ });
  await give.getByLabel("Create and edit").check();
  await give.getByRole("button", { name: /Give access/ }).click();
  await expect(seth.getByRole("listitem", { name: "Access: Nora Lead", exact: true })).toBeVisible();
});

test("a page tree moves to a space in another SBU, keeping its restrictions", async () => {
  await nora.goto(atlasUrl);
  await createPage(nora, "Guide", "guide text");
  await createPage(nora, "Steps", "steps text");
  await nora.goto(`${atlasUrl}/pages/steps/restrictions`);
  await nora.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(nora.getByText("Restriction saved.")).toBeVisible();

  await nora.goto(`${atlasUrl}/pages/guide/organize`);
  await nora.getByRole("combobox", { name: /^Space/ }).selectOption({ label: "Harbor (South)" });
  await nora.getByRole("button", { name: "Choose space" }).click();
  await expect(nora.getByText("This page and the page below it move.")).toBeVisible();
  await nora.getByRole("button", { name: "Move to this space" }).click();
  await expect(nora).toHaveURL(new RegExp(`${harborUrl}/pages/guide$`));
  await expect(nora.getByRole("heading", { name: "Guide", exact: true, level: 1 })).toBeVisible();

  // South's member sees it, but not the restricted page below it.
  await sid.goto(harborUrl);
  await expect(treeItem(sid, "Guide")).toBeVisible();
  await expect(sid.getByRole("link", { name: "Steps" })).toHaveCount(0);
  await expectNotFound(sid, `${harborUrl}/pages/steps`);
  // North's member no longer does, and its old address is like a missing page.
  await expectNotFound(nell, `${atlasUrl}/pages/guide`);
  // Its old address takes those who may view it to the new one.
  await nora.goto(`${atlasUrl}/pages/guide`);
  await expect(nora).toHaveURL(new RegExp(`${harborUrl}/pages/guide$`));
});

test("a page is copied to another space", async () => {
  await nora.goto(atlasUrl);
  await createPage(nora, "Notes", "notes text");
  await nora.goto(`${atlasUrl}/pages/notes/organize`);
  await nora.getByRole("combobox", { name: /^Space/ }).selectOption({ label: "Harbor (South)" });
  await nora.getByRole("button", { name: "Choose space" }).click();
  await nora.getByRole("button", { name: "Copy to this space" }).click();
  // Its title is free there, so it keeps it.
  await expect(nora).toHaveURL(new RegExp(`${harborUrl}/pages/notes$`));
  await expect(nora.getByRole("heading", { name: "Notes", exact: true, level: 1 })).toBeVisible();
  await expect(nora.getByText("Copied from")).toBeVisible();
});

test("an SBU admin archives a space and reactivates it", async () => {
  await nora.goto(`${atlasUrl}/settings`);
  await nora.getByRole("button", { name: "Archive this space" }).click();
  await expect(nora.getByText("This space is archived, so it is read only.")).toBeVisible();
  await nell.goto(atlasUrl);
  await expect(nell.getByText("Archived. This space is read only.")).toBeVisible();
  await expect(nell.getByRole("button", { name: "Create page" })).toHaveCount(0);
  await nell.goto(`${atlasUrl}/pages/notes`);
  await expect(nell.getByText("notes text")).toBeVisible();

  await nora.goto(`${atlasUrl}/settings`);
  await nora.getByRole("button", { name: "Reactivate this space" }).click();
  await expect(nora.getByRole("button", { name: "Archive this space" })).toBeVisible();
  await nell.goto(atlasUrl);
  await expect(nell.getByRole("button", { name: "Create page" })).toBeVisible();
});

test("a space moves to another SBU once both SBUs and an organization admin agree", async () => {
  await nora.goto(`${atlasUrl}/settings`);
  await expect(nora.getByRole("link", { name: "copy this space", exact: true })).toBeVisible();
  await nora.getByRole("combobox", { name: /^SBU/ }).selectOption({ label: "South" });
  await nora.getByRole("button", { name: "Ask to move" }).click();
  await expect(nora.getByRole("heading", { name: "Space moves and copies" })).toBeVisible();

  await seth.goto("/");
  await seth.getByRole("link", { name: "Space requests (1 waiting)" }).click();
  const request = seth.getByRole("listitem", { name: "Move Atlas from North to South" });
  await request.getByRole("button", { name: "Approve the move" }).click();
  await expect(request).toContainText("Waiting for an organization administrator.");

  await admin.goto("/space-requests");
  await admin.getByRole("listitem", { name: "Move Atlas from North to South" }).getByRole("button", { name: "Move it now" }).click();
  await expect(admin.getByRole("region", { name: "Recently closed" }).or(admin.getByText("Move of Atlas to South: Done"))).toBeVisible();

  await sid.goto(atlasUrl);
  await expect(sid.getByRole("heading", { name: "Atlas", level: 1 })).toBeVisible();
  await expect(sid.getByRole("main").getByText("South", { exact: true })).toBeVisible();
  await expectNotFound(nell, atlasUrl);
  // Moving it gave the organization admin nothing.
  await expectNotFound(admin, atlasUrl);
});

test("a space is copied into another SBU when its admin accepts", async () => {
  await seth.goto(`${harborUrl}/copy`);
  await seth.getByRole("combobox", { name: /^SBU/ }).selectOption({ label: "North" });
  await seth.getByLabel("Name of the copy").fill("Harbor for North");
  await seth.getByRole("button", { name: "Copy this space" }).click();
  await expect(seth.getByRole("heading", { name: "Space moves and copies" })).toBeVisible();

  await nora.goto("/space-requests");
  const request = nora.getByRole("listitem", { name: "Copy Harbor into North" });
  await expect(request).toContainText("Pages they can view: 2");
  await request.getByRole("button", { name: "Accept the copy" }).click();
  await expect(nora.getByRole("heading", { name: "Harbor for North", level: 1 })).toBeVisible();
  const copyUrl = new URL(nora.url()).pathname;

  // North's member reads the copy. The page Seth couldn't view wasn't copied.
  await nell.goto(copyUrl);
  await expect(treeItem(nell, "Guide")).toBeVisible();
  await expect(treeItem(nell, "Notes")).toBeVisible();
  await nell.goto(`${copyUrl}/pages/guide`);
  await expect(nell.getByText("guide text")).toBeVisible();
  await nora.goto(copyUrl);
  await expect(nora.getByRole("link", { name: "Steps" })).toHaveCount(0);
});

test("an organization admin deletes an archived space without seeing inside it", async () => {
  await seth.goto(`${harborUrl}/settings`);
  await seth.getByRole("button", { name: "Archive this space" }).click();
  await expect(seth.getByText("This space is archived, so it is read only.")).toBeVisible();

  await admin.goto("/admin/spaces");
  const listed = admin.getByRole("listitem", { name: "Harbor" });
  await expect(listed).toContainText("South. Pages: 3");
  await expect(listed).not.toContainText("Guide");
  await listed.getByLabel("Type Harbor to confirm").fill("Harbor");
  await listed.getByRole("button", { name: "Delete for good" }).click();
  // It leaves the list at once.
  await expect(admin.getByRole("listitem", { name: "Harbor", exact: true })).toHaveCount(0);
  await expectNotFound(seth, harborUrl);
  await expectNotFound(sid, `${harborUrl}/pages/guide`);
  // The copy is a space of its own, so it stays.
  await nell.goto("/spaces");
  await expect(nell.getByRole("link", { name: "Harbor for North" })).toBeVisible();
});
