import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let lead: Page; // SBU and space admin
let writer: Page;
let reader: Page;
let spaceUrl: string;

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

async function invite(browser: Browser, sbu: string, name: string, email: string) {
  await openSbu(admin, sbu);
  const form = admin.locator("form", { has: admin.getByRole("button", { name: "Add or invite" }) });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByRole("button", { name: "Add or invite" }).click();
  const link = await admin.getByLabel("Link", { exact: true }).inputValue();
  return acceptAndSignIn(browser, link, email);
}

const pageUrl = (slug: string) => `${spaceUrl}/pages/${slug}`;
const textOf = (page: Page) => page.getByRole("textbox", { name: "Page text" });
const notice = (page: Page, text: string) => page.getByRole("listitem", { name: text, exact: true });
const bell = (page: Page) => page.getByRole("navigation", { name: "Notifications" });

async function publish(page: Page, title: string) {
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

async function create(title: string, text: string) {
  await writer.goto(spaceUrl);
  await writer.getByLabel("Page title").fill(title);
  await writer.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
  await writer.keyboard.type(text);
  await publish(writer, title);
}

async function addText(slug: string, title: string, text: string) {
  await writer.goto(`${pageUrl(slug)}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
  await writer.keyboard.type(text);
  await publish(writer, title);
}

/** The worker runs every 5 seconds. */
async function expectNotice(page: Page, text: string) {
  await expect(async () => {
    await page.goto("/notifications");
    await expect(notice(page, text)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 25_000 });
}

async function expectUnread(page: Page, text: string) {
  await page.goto("/");
  await expect(bell(page).getByRole("link")).toHaveText(text);
}

async function expectNotFound(page: Page, url: string) {
  const response = await page.goto(url);
  expect(response!.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found or no access" })).toBeVisible();
}

async function readAll(page: Page) {
  await page.goto("/notifications");
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByText("All marked read.")).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat5@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat5@example.com");
  for (const name of ["Announcers", "Bystanders"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Announcers", "Lia Leader", "lia5@example.com");
  writer = await invite(browser, "Announcers", "Wade Writer", "wade5@example.com");
  reader = await invite(browser, "Announcers", "Rita Reader", "rita5@example.com");
  await invite(browser, "Bystanders", "Olaf Outsider", "olaf5@example.com");
  await openSbu(admin, "Announcers");
  await admin
    .getByRole("listitem", { name: "Lia Leader" })
    .getByRole("button", { name: "Make SBU administrator" })
    .click();
  await expect(admin.getByText("(lia5@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Announcers");
  await lead.getByLabel("Space name").fill("Bulletins");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Bulletins" }).click();
  await expect(lead.getByRole("heading", { name: "Bulletins" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
});

test("someone watching a page gets one notice for repeated publishes, and opens it", async () => {
  await create("Rota", "Monday");
  await reader.goto(pageUrl("rota"));
  await reader.getByRole("button", { name: "Watch", exact: true }).click();
  await expect(reader.getByRole("button", { name: "Stop watching" })).toBeVisible();
  await addText("rota", "Rota", " Tuesday");
  await addText("rota", "Rota", " Wednesday");
  const text = "Wade Writer published changes to Rota";
  await expectNotice(reader, text);
  await reader.waitForTimeout(6_000);
  await reader.reload();
  await expect(notice(reader, text)).toHaveCount(1);
  await expect(notice(reader, text)).toContainText("Unread");
  await expectUnread(reader, "Notifications (1 unread)");
  // Opening the page another way doesn't mark it read.
  await reader.goto(pageUrl("rota"));
  await expectUnread(reader, "Notifications (1 unread)");
  await reader.goto("/notifications");
  await notice(reader, text).getByRole("button", { name: "Open" }).click();
  await expect(reader.getByRole("heading", { name: "Rota", level: 1 })).toBeVisible();
  await expectUnread(reader, "Notifications");
  await expectUnread(writer, "Notifications");
});

test("a mention and a task each tell the person, and nobody in a draft", async () => {
  await create("Minutes", "Present: ");
  await writer.goto(`${pageUrl("minutes")}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
  await writer.keyboard.press("ControlOrMeta+End");
  await writer.keyboard.type("@Rita");
  await writer.getByRole("listbox").getByRole("option", { name: "Rita Reader" }).click();
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  await expectUnread(reader, "Notifications");
  await writer.keyboard.press("Enter");
  await writer.keyboard.type("[ ] Book the room");
  await writer.getByRole("button", { name: "Publish" }).click();
  await expect(writer.getByRole("heading", { name: "Minutes", level: 1 })).toBeVisible();
  await expectNotice(reader, "Wade Writer mentioned you on Minutes");
  await notice(reader, "Wade Writer mentioned you on Minutes").getByRole("button", { name: "Mark read" }).click();
  await expect(notice(reader, "Wade Writer mentioned you on Minutes")).not.toContainText("Unread");
  await expect(bell(reader).getByRole("link")).toHaveText("Notifications");
});

test("a person given a task is told", async () => {
  await writer.goto(`${pageUrl("minutes")}/edit`);
  await textOf(writer).getByText("Book the room", { exact: true }).click();
  const find = writer.getByLabel("Assign to");
  await find.fill("Lia");
  await writer.getByRole("button", { name: "Find", exact: true }).click();
  await writer.getByRole("button", { name: "Lia Leader", exact: true }).click();
  await expect(writer.getByText("Assigned to Lia Leader")).toBeVisible();
  await publish(writer, "Minutes");
  await expectNotice(lead, "Wade Writer gave you a task on Minutes");
  await readAll(lead);
});

test("watching a space covers its pages, and one can be silenced", async () => {
  await reader.goto(spaceUrl);
  await reader.getByRole("button", { name: "Watch this space" }).click();
  await expect(reader.getByRole("button", { name: "Stop watching this space" })).toBeVisible();
  await reader.goto(pageUrl("minutes"));
  await expect(reader.getByText("You watch this page because you watch its space.")).toBeVisible();
  await reader.getByRole("button", { name: "Stop watching" }).click();
  await expect(reader.getByRole("button", { name: "Watch", exact: true })).toBeVisible();

  await reader.goto("/account/notifications");
  await expect(reader.getByRole("listitem", { name: "Bulletins" })).toBeVisible();
  await expect(reader.getByRole("listitem", { name: "Minutes" })).toContainText("not watched");

  await addText("minutes", "Minutes", "More. ");
  await create("Fresh news", "Just in");
  await expectNotice(reader, "Wade Writer published changes to Fresh news");
  await expect(notice(reader, "Wade Writer published changes to Minutes")).toHaveCount(0);
  await readAll(reader);
});

test("sharing tells those who can view the page, and who can't, for whom an admin is asked", async () => {
  await writer.goto(pageUrl("rota"));
  await writer.getByRole("link", { name: "Share" }).click();
  await expect(writer.getByLabel("Link to this page")).toHaveValue(new RegExp(`${pageUrl("rota")}$`));
  for (const name of ["Rita Reader", "Olaf Outsider"]) {
    await writer.getByLabel("Find a person or group by name").fill(name);
    await writer.getByRole("button", { name: "Find", exact: true }).click();
    await writer.getByRole("button", { name: `Add ${name}` }).click();
  }
  await writer.getByLabel("Note (optional)").fill("Please check <b>this</b>");
  await writer.getByRole("button", { name: "Share", exact: true }).click();
  const without = writer.getByRole("list", { name: "Without access" });
  await expect(without).toContainText("Olaf Outsider");
  await expect(without).not.toContainText("Rita Reader");
  await without.getByRole("button", { name: "Ask an administrator to give Olaf Outsider access" }).click();
  await expect(without).toContainText("An administrator was asked.");

  await reader.goto("/notifications");
  await expect(notice(reader, "Wade Writer shared Rota with you")).toContainText("Please check <b>this</b>");
  await lead.goto("/notifications");
  const asked = notice(lead, "Wade Writer asked for access for Olaf Outsider to Rota in Bulletins");
  await asked.getByRole("button", { name: "Open" }).click();
  await expect(lead.getByRole("heading", { name: "Access requests and restricted pages" })).toBeVisible();
  await expect(lead.getByText(/Wade Writer asked for Olaf Outsider \(olaf5@example.com\)/)).toBeVisible();
});

test("restricting a page takes its notices off the list and the count", async () => {
  await expectUnread(reader, "Notifications (1 unread)");
  await writer.goto(`${pageUrl("rota")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();
  await expectUnread(reader, "Notifications");
  await reader.goto("/notifications");
  await expect(reader.getByText("Rota")).toHaveCount(0);
});

test("email choices and automatic watching are kept", async () => {
  await writer.goto("/account/notifications");
  await expect(writer.getByText("Email is off on this installation.")).toBeVisible();
  const changes = writer.getByLabel("Changes are published on what I watch");
  const auto = writer.getByLabel("Watch pages that I create or edit");
  await expect(changes).not.toBeChecked();
  await expect(writer.getByLabel("Someone mentions me")).toBeChecked();
  await changes.check();
  await auto.uncheck();
  await writer.getByRole("button", { name: "Save choices" }).click();
  await expect(changes).toBeChecked();
  await writer.reload();
  await expect(changes).toBeChecked();
  await expect(auto).not.toBeChecked();
  await create("Unwatched", "Text");
  await expect(writer.getByRole("button", { name: "Watch", exact: true })).toBeVisible();
});

test("each screen states its access", async () => {
  await expectNotFound(admin, `${pageUrl("rota")}/share`);
  await expectNotFound(reader, `${pageUrl("rota")}/share`);
  await expectNotFound(reader, `${pageUrl("missing")}/share`);
  const anonymous = await (await reader.context().browser()!.newContext()).newPage();
  for (const path of ["/notifications", "/account/notifications", `${pageUrl("minutes")}/share`]) {
    await anonymous.goto(path);
    await expect(anonymous).toHaveURL(/sign-in/);
    await expect(bell(anonymous)).toHaveCount(0);
  }
  expect((await reader.goto("/notifications?before=x"))!.status()).toBe(404);
});
