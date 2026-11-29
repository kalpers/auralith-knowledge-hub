import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let lead: Page; // SBU admin, so also the space's admin
let writer: Page;
let reader: Page; // From another SBU, with view only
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
const content = (page: Page) => page.getByRole("article", { name: "Page content" });

async function publish(page: Page, title: string) {
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

async function create(title: string, options: { text?: string; parent?: string; template?: string } = {}) {
  await writer.goto(options.parent ? pageUrl(options.parent) : spaceUrl);
  await writer.getByLabel("Page title").fill(title);
  if (options.template) await writer.getByLabel("Template").selectOption({ label: options.template });
  await writer.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(writer)).toBeVisible();
  if (options.text) {
    await textOf(writer).click();
    await writer.keyboard.type(options.text);
  }
}

/** Types a one-word slash command on a new line at the end, out of any list, and picks the first match. */
async function insert(page: Page, word: string) {
  await textOf(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`/${word}`);
  await expect(page.getByRole("listbox", { name: "Insert" })).toBeVisible();
  await page.keyboard.press("Enter");
}

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat8@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat8@example.com");
  for (const name of ["Makers", "Guests"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Makers", "Lou Lead", "lou8@example.com");
  writer = await invite(browser, "Makers", "Wes Writer", "wes8@example.com");
  reader = await invite(browser, "Guests", "Rae Reader", "rae8@example.com");
  await openSbu(admin, "Makers");
  await admin.getByRole("listitem", { name: "Lou Lead" }).getByRole("button", { name: "Make SBU administrator" }).click();
  await expect(admin.getByText("(lou8@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Makers");
  await lead.getByLabel("Space name").fill("Workshop");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Workshop" }).click();
  await expect(lead.getByRole("heading", { name: "Workshop" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  await lead.getByRole("button", { name: "Give access to Guests" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Guests", exact: true })).toBeVisible();
});

test("an SBU admin makes a template, an editor makes a page from it, and changing the template leaves the page alone", async () => {
  await openSbu(lead, "Makers");
  await lead.getByRole("link", { name: "Templates for this SBU" }).click();
  await lead.getByLabel("Template name").fill("Standup notes");
  await lead.getByRole("button", { name: "Create template" }).click();
  const templateText = lead.getByRole("textbox", { name: "Template text" });
  await expect(templateText).toBeVisible();
  await templateText.click();
  await lead.keyboard.type("Yesterday, today and blockers.");
  await lead.getByRole("button", { name: "Save template" }).click();
  await expect(lead.getByText("Template saved.")).toBeVisible();
  const templateUrl = lead.url();

  // A writer can't open the template itself.
  expect((await writer.goto(templateUrl))!.status()).toBe(404);

  await create("Monday standup", { template: "Standup notes" });
  await expect(textOf(writer)).toContainText("Yesterday, today and blockers.");
  await publish(writer, "Monday standup");

  await lead.goto(templateUrl);
  await lead.getByRole("textbox", { name: "Template text" }).click();
  await lead.keyboard.press("Control+End");
  await lead.keyboard.type(" Changed later.");
  await lead.getByRole("button", { name: "Save template" }).click();
  await expect(lead.getByText("Template saved.")).toBeVisible();

  await writer.goto(pageUrl("monday-standup"));
  await expect(content(writer)).toHaveText("Yesterday, today and blockers.");
});

test("a page starts from a starter template", async () => {
  await create("Kickoff", { template: "Meeting notes" });
  await expect(textOf(writer).getByRole("heading", { name: "Next steps" })).toBeVisible();
  await publish(writer, "Kickoff");
  await expect(content(writer).getByRole("heading", { name: "Decisions" })).toBeVisible();
});

test("macros are inserted from the slash menu, and a reader sees only what they may view", async () => {
  await create("Open notes", { text: "Anyone may read this.", parent: "kickoff" });
  await publish(writer, "Open notes");
  await create("Private notes", { text: "Only the team.", parent: "kickoff" });
  await publish(writer, "Private notes");
  await writer.goto(`${pageUrl("private-notes")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();

  await writer.goto(`${pageUrl("kickoff")}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await insert(writer, "child");
  await expect(writer.getByRole("group", { name: "Child pages" })).toBeVisible();
  await insert(writer, "recently");
  await insert(writer, "include");
  const include = writer.getByRole("group", { name: "Include page" });
  await include.getByLabel("Page to include").fill("Private");
  await include.getByRole("button", { name: "Find page" }).click();
  await include.getByRole("button", { name: /^Private notes/ }).click();
  await expect(include.getByRole("status").first()).toHaveText("Shows Private notes");
  await publish(writer, "Kickoff");

  const childList = (page: Page) => content(page).getByRole("region", { name: "Child pages" });
  const recent = (page: Page) => content(page).getByRole("region", { name: "Recently updated" });
  const included = (page: Page) => content(page).getByRole("region", { name: "Include page" });
  await expect(childList(writer).getByRole("link", { name: "Private notes" })).toBeVisible();
  await expect(included(writer)).toContainText("Only the team.");

  await reader.goto(pageUrl("kickoff"));
  await expect(childList(reader).getByRole("link", { name: "Open notes" })).toBeVisible();
  await expect(childList(reader).getByRole("link", { name: "Private notes" })).toHaveCount(0);
  await expect(recent(reader).getByRole("link", { name: "Open notes" })).toBeVisible();
  await expect(recent(reader).getByRole("link", { name: "Private notes" })).toHaveCount(0);
  await expect(included(reader)).toHaveText("Not found or no access");
  await expect(content(reader)).not.toContainText("Only the team.");
});

test("two editors see a macro one of them adds", async () => {
  await writer.goto(`${pageUrl("open-notes")}/edit`);
  await lead.goto(`${pageUrl("open-notes")}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await expect(textOf(lead)).toBeVisible();
  await insert(lead, "downloads");
  await expect(textOf(writer).getByText("File list: this page's files")).toBeVisible();
  await expect(lead.getByText("All changes saved.")).toBeVisible();
  await lead.getByRole("button", { name: "Close" }).click();
  // Once the other editor has left, publishing asks nothing.
  await expect(writer.getByRole("list", { name: "Editing now" }).getByRole("listitem")).toHaveCount(1);
  await publish(writer, "Open notes");
  await expect(content(writer).getByRole("region", { name: "File list" })).toHaveText("No files.");
});

test("a space admin saves a page as a template, and an organization admin hides a starter", async () => {
  await lead.goto(pageUrl("monday-standup"));
  await lead.getByRole("button", { name: "More actions" }).click();
  await lead.getByRole("link", { name: "Save as template" }).click();
  await lead.getByLabel("Offered in").selectOption({ label: "This space" });
  await lead.getByLabel("Template name").fill("Standup from a page");
  await lead.getByRole("button", { name: "Save as template" }).click();
  await expect(lead.getByRole("textbox", { name: "Template text" })).toContainText("Yesterday, today and blockers.");

  // A writer may view the page but manages no templates.
  await writer.goto(`${pageUrl("monday-standup")}/template`);
  await expect(writer.getByText("You don't manage templates for this space, its SBU or the organization.")).toBeVisible();

  await admin.goto("/");
  await admin.getByRole("button", { name: /^Your account/ }).click();
  await admin.getByRole("link", { name: "Organization templates" }).click();
  await admin.getByRole("listitem", { name: "Decision record" }).getByRole("button", { name: "Hide Decision record" }).click();
  await expect(admin.getByText("No longer offered.")).toBeVisible();
  await writer.goto(spaceUrl);
  await expect(writer.getByLabel("Template").locator("option", { hasText: "Decision record" })).toHaveCount(0);
  await expect(writer.getByLabel("Template").locator("option", { hasText: "Standup from a page" })).toHaveCount(1);
  await admin.reload();
  await admin.getByRole("listitem", { name: "Decision record" }).getByRole("button", { name: "Offer Decision record" }).click();
  await expect(admin.getByText("Offered again.")).toBeVisible();
});
