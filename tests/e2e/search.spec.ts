import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let lead: Page; // SBU and space admin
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
const results = (page: Page) => page.getByRole("region", { name: "Results" });

async function publish(page: Page, title: string) {
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

async function create(title: string, text: string, parent?: string) {
  await writer.goto(parent ? pageUrl(parent) : spaceUrl);
  await writer.getByLabel("Page title").fill(title);
  await writer.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
  await writer.keyboard.type(text);
  await publish(writer, title);
}

/** From the search box at the top of every screen. */
async function searchFor(page: Page, words: string) {
  await page.goto("/");
  await page.getByRole("search").getByLabel("Search").fill(words);
  await page.getByRole("search").getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("heading", { name: "Search", level: 1 })).toBeVisible();
}

/** Ctrl+K, once the screen's script is ready to hear it. */
async function openQuickFind(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Quick find" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat7@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat7@example.com");
  for (const name of ["Finders", "Visitors"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Finders", "Lou Lead", "lou7@example.com");
  writer = await invite(browser, "Finders", "Wes Writer", "wes7@example.com");
  reader = await invite(browser, "Visitors", "Rae Reader", "rae7@example.com");
  await openSbu(admin, "Finders");
  await admin.getByRole("listitem", { name: "Lou Lead" }).getByRole("button", { name: "Make SBU administrator" }).click();
  await expect(admin.getByText("(lou7@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Finders");
  await lead.getByLabel("Space name").fill("Library");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Library" }).click();
  await expect(lead.getByRole("heading", { name: "Library" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  await lead.getByRole("button", { name: "Give access to Visitors" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Visitors", exact: true })).toBeVisible();
});

test("a reader finds a published page by a word in it, but not by a word only in the draft", async () => {
  await create("Harbour plans", "The lighthouse keeper writes weekly reports.");
  await writer.goto(`${pageUrl("harbour-plans")}/edit`);
  await textOf(writer).click();
  await writer.keyboard.press("End");
  await writer.keyboard.type(" Unpublished marmalade.");
  await expect(writer.getByText("All changes saved.")).toBeVisible();

  await searchFor(reader, "lighthouse");
  const found = results(reader).getByRole("listitem");
  await expect(found).toHaveCount(1);
  await expect(found.getByRole("link", { name: "Harbour plans" })).toBeVisible();
  await expect(found.locator("mark")).toHaveText("lighthouse");
  // English matches forms of a word (8.6).
  await searchFor(reader, "report");
  await expect(results(reader).getByRole("link", { name: "Harbour plans" })).toBeVisible();

  for (const person of [reader, writer]) {
    await searchFor(person, "marmalade");
    await expect(results(person).getByText("Nothing found that you can view.")).toBeVisible();
  }
});

test("restricting a child page removes it from search and quick find", async () => {
  await create("Tide tables", "Spring tides and neap tides.", "harbour-plans");
  await searchFor(reader, "neap");
  await expect(results(reader).getByRole("link", { name: "Tide tables" })).toBeVisible();

  await writer.goto(`${pageUrl("tide-tables")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();

  await searchFor(reader, "neap");
  await expect(results(reader).getByText("Nothing found that you can view.")).toBeVisible();
  const dialog = await openQuickFind(reader);
  await dialog.getByRole("combobox").fill("tide");
  await expect(dialog.getByRole("status")).toHaveText("0 results");
  await dialog.getByRole("button", { name: "Close" }).click();

  await searchFor(writer, "neap");
  await expect(results(writer).getByRole("link", { name: "Tide tables" })).toBeVisible();
});

test("quick find works with the keyboard alone", async () => {
  await reader.goto("/");
  const dialog = await openQuickFind(reader);
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await reader.keyboard.type("harb");
  await expect(dialog.getByRole("option", { name: /Harbour plans/ })).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText("1 result");
  await reader.keyboard.press("ArrowDown");
  await reader.keyboard.press("ArrowUp");
  await expect(dialog.getByRole("option", { name: /Harbour plans/ })).toHaveAttribute("aria-selected", "true");
  await reader.keyboard.press("Enter");
  await expect(reader.getByRole("heading", { name: "Harbour plans", level: 1 })).toBeVisible();

  // With nothing typed, recent items, newest first.
  await openQuickFind(reader);
  await dialog.getByRole("combobox").fill("");
  await expect(dialog.getByRole("option").first()).toContainText("Harbour plans");
  await reader.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // The last choice searches everything.
  await reader.getByRole("button", { name: /Quick find/ }).click();
  await reader.keyboard.type("lighthouse");
  const searchAll = dialog.getByRole("option", { name: /Search for "lighthouse"/ });
  await expect(searchAll).toBeVisible();
  await searchAll.click();
  await expect(results(reader).getByRole("link", { name: "Harbour plans" })).toBeVisible();
});

test("an editor adds labels, a reader follows one and filters by it", async () => {
  await reader.goto(pageUrl("harbour-plans"));
  await expect(reader.getByLabel(/Labels to add/)).toHaveCount(0);

  await writer.goto(pageUrl("harbour-plans"));
  await writer.getByLabel(/Labels to add/).fill("Maritime safety");
  await writer.getByRole("button", { name: "Add labels" }).click();
  await expect(writer.getByText("Labels saved.")).toBeVisible();
  const labels = writer.getByRole("region", { name: "Labels" });
  await expect(labels.getByRole("link", { name: "maritime" })).toBeVisible();
  await expect(labels.getByRole("link", { name: "safety" })).toBeVisible();
  await labels.getByRole("button", { name: "Remove label safety" }).click();
  await expect(labels.getByRole("link", { name: "safety" })).toHaveCount(0);
  await writer.getByLabel(/Labels to add/).fill("two.words");
  await writer.getByRole("button", { name: "Add labels" }).click();
  await expect(writer.getByRole("alert").filter({ hasText: "without spaces" })).toBeVisible();

  await reader.goto(pageUrl("harbour-plans"));
  await reader.getByRole("region", { name: "Labels" }).getByRole("link", { name: "maritime" }).click();
  await expect(reader.getByRole("heading", { name: "Label: maritime" })).toBeVisible();
  await expect(reader.getByRole("list", { name: "Pages with this label" }).getByRole("link", { name: "Harbour plans" })).toBeVisible();

  await searchFor(reader, "keeper");
  // The filters start closed until one is in use (Phase 16).
  await reader.getByRole("search", { name: "Search with filters" }).getByText("Filters").click();
  await reader.getByLabel(/^Labels, apart by spaces/).fill("maritime");
  await reader.getByRole("search", { name: "Search with filters" }).getByRole("button", { name: "Search" }).click();
  await expect(results(reader).getByRole("link", { name: "Harbour plans" })).toBeVisible();
  await reader.getByLabel(/^Labels, apart by spaces/).fill("maritime missing");
  await reader.getByRole("search", { name: "Search with filters" }).getByRole("button", { name: "Search" }).click();
  await expect(results(reader).getByText("Nothing found that you can view.")).toBeVisible();
});

test("a reader stars a page and a space, and sees their recent items", async () => {
  await reader.goto(pageUrl("harbour-plans"));
  await reader.getByRole("button", { name: "Add to favorites" }).click();
  await expect(reader.getByText("Added to your favorites.")).toBeVisible();
  await reader.goto(spaceUrl);
  await reader.getByRole("button", { name: "Add space to favorites" }).click();
  await expect(reader.getByText("Added to your favorites.")).toBeVisible();

  await reader.getByRole("navigation", { name: "Your places" }).getByRole("link", { name: "Favorites" }).click();
  const starred = reader.getByRole("list", { name: "Favorites" });
  await expect(starred.getByRole("link", { name: "Library" })).toBeVisible();
  await expect(starred.getByRole("link", { name: "Harbour plans" })).toBeVisible();
  // Private to them.
  await writer.goto("/favorites");
  await expect(writer.getByText(/No favorites yet/)).toBeVisible();

  await reader.getByRole("navigation", { name: "Your places" }).getByRole("link", { name: "Recent" }).click();
  const recent = reader.getByRole("list", { name: "Recent items" });
  await expect(recent.getByRole("listitem").first()).toContainText("Library");
  await expect(recent.getByRole("link", { name: "Harbour plans" })).toBeVisible();
  await expect(recent.getByRole("link", { name: "Tide tables" })).toHaveCount(0);
});

test("an admin sets search to exact words, and back", async () => {
  await admin.goto("/admin/settings");
  await admin.getByLabel(/Exact words/).check();
  await admin.getByRole("button", { name: "Save search language" }).click();
  await expect(admin.getByText("Saved. Search now uses this language.")).toBeVisible();
  await searchFor(reader, "report");
  await expect(results(reader).getByText("Nothing found that you can view.")).toBeVisible();
  await searchFor(reader, "reports");
  await expect(results(reader).getByRole("link", { name: "Harbour plans" })).toBeVisible();

  await admin.goto("/admin/settings");
  await admin.getByLabel(/English, matching forms/).check();
  await admin.getByRole("button", { name: "Save search language" }).click();
  await expect(admin.getByText("Saved. Search now uses this language.")).toBeVisible();
  await searchFor(reader, "report");
  await expect(results(reader).getByRole("link", { name: "Harbour plans" })).toBeVisible();
});
