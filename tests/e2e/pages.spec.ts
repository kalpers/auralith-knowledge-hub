import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page; // organization admin
let lead: Page; // SBU and space admin
let writer: Page; // edits
let reader: Page; // views only, through another SBU
let spaceUrl: string;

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

/** Creates a page in the space, or below the page that is open. */
async function createPage(page: Page, title: string, text: string) {
  await page.getByLabel("Page title").fill(title);
  await page.getByRole("button", { name: "Create page" }).click();
  await expect(page.getByRole("heading", { name: "Edit page" })).toBeVisible();
  await page.getByRole("textbox", { name: "Page text" }).click();
  await page.keyboard.type(text);
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

async function expectNotFound(page: Page, url: string) {
  const response = await page.goto(url);
  expect(response!.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found or no access" })).toBeVisible();
}

const treeItem = (page: Page, title: string) =>
  page.getByRole("navigation", { name: "Pages" }).getByRole("listitem", { name: title, exact: true });

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat@example.com");
  for (const name of ["Writers", "Readers"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Writers", "Lee Lead", "lee@example.com");
  writer = await invite(browser, "Writers", "Wren Writer", "wren@example.com");
  reader = await invite(browser, "Readers", "Rae Reader", "rae@example.com");
  await openSbu(admin, "Writers");
  await admin
    .getByRole("listitem", { name: "Lee Lead" })
    .getByRole("button", { name: "Make SBU administrator" })
    .click();
  await expect(admin.getByText("(lee@example.com), admin, active")).toBeVisible();

  await openSbu(lead, "Writers");
  await lead.getByLabel("Space name").fill("Handbook");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Handbook" }).click();
  await expect(lead.getByRole("heading", { name: "Handbook" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  await lead.getByRole("button", { name: "Give access to Readers" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Readers", exact: true })).toBeVisible();
});

test("a writer publishes a page and a reader reads it", async () => {
  await writer.goto(spaceUrl);
  await createPage(writer, "Welcome", "Hello everyone");
  await reader.goto(spaceUrl);
  await reader.getByRole("link", { name: "Welcome" }).click();
  await expect(reader.getByText("Hello everyone")).toBeVisible();
  await expect(reader.getByRole("link", { name: "Edit" })).toHaveCount(0);
});

test("formatting and links are kept", async () => {
  await writer.goto(`${pageUrl("welcome")}/edit`);
  const text = writer.getByRole("textbox", { name: "Page text" });
  await text.click();
  await writer.keyboard.press("Control+End");
  await writer.keyboard.press("Enter");
  await writer.getByRole("button", { name: "Bold" }).click();
  await writer.keyboard.type("Strong words");
  await writer.keyboard.press("Enter");
  await writer.getByRole("button", { name: "Bold" }).click();
  await writer.keyboard.type("site");
  await writer.keyboard.press("Shift+Home");
  // The browser tells the editor about the selection a moment later.
  await writer.waitForTimeout(300);
  await writer.getByLabel("Link address").fill("https://example.com/");
  await writer.getByRole("button", { name: "Link", exact: true }).click();
  await writer.getByRole("button", { name: "Publish" }).click();
  await expect(writer.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();
  await reader.goto(pageUrl("welcome"));
  await expect(reader.locator("article strong")).toHaveText("Strong words");
  await expect(reader.getByRole("link", { name: "site" })).toHaveAttribute("href", "https://example.com/");
});

test("readers never see the draft, and drafts are saved", async () => {
  await writer.goto(`${pageUrl("welcome")}/edit`);
  await writer.getByRole("textbox", { name: "Page text" }).click();
  await writer.keyboard.press("Control+End");
  await writer.keyboard.type(" SECRET DRAFT");
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  await writer.reload();
  await expect(writer.getByRole("textbox", { name: "Page text" })).toContainText("SECRET DRAFT");
  const response = await reader.goto(pageUrl("welcome"));
  expect(await response!.text()).not.toContain("SECRET DRAFT");
  await expectNotFound(reader, `${pageUrl("welcome")}/edit`);
});

test("a renamed page keeps its old address", async () => {
  await writer.goto(`${pageUrl("welcome")}/edit`);
  await writer.getByLabel("Title").fill("Start here");
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  await reader.goto(spaceUrl);
  await expect(treeItem(reader, "Welcome")).toBeVisible();
  await writer.getByRole("button", { name: "Publish" }).click();
  await expect(writer.getByRole("heading", { name: "Start here", level: 1 })).toBeVisible();
  await reader.goto(pageUrl("welcome"));
  await expect(reader).toHaveURL(pageUrl("start-here"));
});

test("a title in use is refused", async () => {
  await writer.goto(spaceUrl);
  await writer.getByLabel("Page title").fill("START here");
  await writer.getByRole("button", { name: "Create page" }).click();
  await expect(writer.getByText("This title can't be used.")).toBeVisible();
});

const textOf = (page: Page) => page.getByRole("textbox", { name: "Page text" });
const editing = (page: Page, name: string) =>
  page.getByRole("list", { name: "Editing now" }).getByRole("listitem", { name, exact: true });

async function openEditor(page: Page, slug: string) {
  await page.goto(`${pageUrl(slug)}/edit`);
  await expect(textOf(page)).toBeVisible();
}

async function typeAtEnd(page: Page, value: string) {
  await textOf(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(value);
}

test("two people edit together and see each other", async () => {
  await openEditor(lead, "start-here");
  await openEditor(writer, "start-here");
  for (const page of [lead, writer]) {
    await expect(editing(page, "Lee Lead")).toContainText("LL");
    await expect(editing(page, "Wren Writer")).toContainText("WW");
  }
  await typeAtEnd(writer, " Writer was here.");
  await typeAtEnd(lead, " Lead was here.");
  for (const page of [lead, writer]) {
    await expect(textOf(page)).toContainText("Writer was here.");
    await expect(textOf(page)).toContainText("Lead was here.");
  }
  const caret = writer.locator(".live-caret-label");
  await expect(caret).toHaveText("LL");
  await expect(caret).toHaveAttribute("data-name", "Lee Lead");
  await editing(writer, "Lee Lead").focus();
  await expect(writer.getByText("Lee Lead", { exact: true })).toBeVisible();

  await writer.getByLabel("Title").fill("Start here now");
  await expect(lead.getByLabel("Title")).toHaveValue("Start here now");
  await lead.getByLabel("Title").fill("Start here");
  await expect(writer.getByLabel("Title")).toHaveValue("Start here");
  await reader.goto(pageUrl("start-here"));
  await expect(reader.getByText("was here")).toHaveCount(0);
  await expect(reader.getByText("LL", { exact: true })).toHaveCount(0);
});

test("undo takes back only your own changes", async () => {
  await typeAtEnd(writer, " MINE");
  await expect(textOf(lead)).toContainText("MINE");
  await typeAtEnd(lead, " YOURS");
  await expect(textOf(writer)).toContainText("YOURS");
  await writer.getByRole("button", { name: "Undo" }).click();
  await expect(textOf(writer)).not.toContainText("MINE");
  await expect(textOf(lead)).not.toContainText("MINE");
  await expect(textOf(writer)).toContainText("YOURS");
});

test("publishing while others edit warns first, and names them", async () => {
  await writer.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(writer.getByText("Lee Lead is still editing.")).toBeVisible();
  await writer.getByRole("button", { name: "Cancel" }).click();
  await expect(writer.getByText("Lee Lead is still editing.")).toHaveCount(0);
  await writer.getByRole("button", { name: "Publish", exact: true }).click();
  await writer.getByRole("button", { name: "Publish anyway" }).click();
  await expect(writer.getByRole("heading", { name: "Start here", level: 1 })).toBeVisible();
  await reader.goto(pageUrl("start-here"));
  await expect(reader.getByText("YOURS")).toBeVisible();
  // The other editor carries on, and no longer sees the one who left.
  await expect(editing(lead, "Wren Writer")).toHaveCount(0);
  await typeAtEnd(lead, " Still going.");
  await expect(lead.getByText("All changes saved.")).toBeVisible();
  await lead.getByRole("button", { name: "Close" }).click();
  await expect(lead.getByText("There are unpublished changes.")).toBeVisible();
});

test("typing continues while the connection is lost, and merges afterwards", async ({ browser }) => {
  // Playwright can cut a WebSocket it routes.
  const context = await browser.newContext({ storageState: await writer.context().storageState() });
  const page = await context.newPage();
  let cut = false;
  const open: { close(): Promise<void> }[] = [];
  await page.routeWebSocket(/:3101/, (socket) => {
    if (cut) void socket.close();
    else {
      socket.connectToServer();
      open.push(socket);
    }
  });
  await openEditor(page, "start-here");
  await openEditor(lead, "start-here");
  cut = true;
  for (const socket of open) await socket.close();
  await expect(page.getByText("Reconnecting. Keep this tab open")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeDisabled();
  await typeAtEnd(page, " Typed offline.");
  await typeAtEnd(lead, " Typed online.");
  cut = false;
  for (const editor of [page, lead]) {
    await expect(textOf(editor)).toContainText("Typed offline.", { timeout: 20_000 });
    await expect(textOf(editor)).toContainText("Typed online.");
  }
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await context.close();
});

test("a draft is discarded by name, and recovered", async () => {
  await openEditor(writer, "start-here");
  await expect(editing(lead, "Wren Writer")).toBeVisible();
  await writer.getByRole("button", { name: "Discard draft" }).click();
  await expect(writer.getByText("This discards unpublished changes by Lee Lead, Wren Writer.")).toBeVisible();
  await writer.getByRole("button", { name: "Discard changes" }).click();
  await expect(writer.getByRole("heading", { name: "Start here", level: 1 })).toBeVisible();
  await expect(writer.getByText("There are unpublished changes.")).toHaveCount(0);
  // The other editor is stopped, and keeps their own words.
  await expect(lead.getByText("This draft was replaced.")).toBeVisible();
  await expect(lead.getByRole("button", { name: "Copy my text" })).toBeVisible();
  await expect(lead.getByRole("button", { name: "Publish", exact: true })).toBeDisabled();
  await lead.getByRole("button", { name: "Reload" }).click();
  await expect(textOf(lead)).toBeVisible();
  await expect(textOf(lead)).not.toContainText("Typed offline.");

  await expectNotFound(reader, `${pageUrl("start-here")}/drafts`);
  await writer.getByRole("link", { name: "Discarded drafts" }).click();
  await writer.getByRole("link", { name: "Preview" }).click();
  await expect(writer.getByLabel("Page content")).toContainText("Typed offline.");
  await writer.getByRole("button", { name: "Recover" }).click();
  await expect(writer.getByText("Recovered. It is the draft again.")).toBeVisible();
  await openEditor(writer, "start-here");
  await expect(textOf(writer)).toContainText("Typed offline.");
  await writer.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(writer.getByRole("heading", { name: "Start here", level: 1 })).toBeVisible();
});

test("an editor whose access is removed is stopped at once", async () => {
  await openEditor(writer, "start-here");
  await typeAtEnd(writer, " Before.");
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  await lead.goto(`${pageUrl("start-here")}/restrictions`);
  await lead.getByRole("button", { name: "Restrict editing" }).click();
  await expect(lead.getByText("Restriction saved.")).toBeVisible();
  await expect(writer.getByText("You can't edit this page now.")).toBeVisible();
  await expect(textOf(writer)).toHaveAttribute("contenteditable", "false");
  await expect(writer.getByRole("list", { name: "Editing now" }).getByText("LL", { exact: true })).toHaveCount(0);
  await openEditor(lead, "start-here");
  await expect(textOf(lead)).toContainText("Before.");
  await lead.goto(`${pageUrl("start-here")}/restrictions`);
  await lead.getByRole("button", { name: /^Remove/ }).first().click();
  await writer.getByRole("button", { name: "Reload" }).click();
  await expect(textOf(writer)).toContainText("Before.");
  await writer.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(writer.getByRole("heading", { name: "Start here", level: 1 })).toBeVisible();
});

test("pages move by keyboard and by drag", async () => {
  await writer.goto(pageUrl("start-here"));
  await createPage(writer, "Chapter", "chapter text");
  await writer.goto(spaceUrl);
  await createPage(writer, "Appendix", "appendix text");
  await writer.goto(`${pageUrl("appendix")}/organize`);
  await writer.getByLabel("New parent").selectOption({ label: "Start here" });
  await writer.getByRole("button", { name: "Move page" }).click();
  await expect(writer.getByText("Moved.")).toBeVisible();
  await reader.goto(spaceUrl);
  await expect(treeItem(reader, "Start here").getByRole("listitem", { name: "Appendix" })).toBeVisible();

  await writer.goto(spaceUrl);
  const nav = writer.getByRole("navigation", { name: "Pages" });
  await nav
    .getByRole("link", { name: "Appendix" })
    .locator("xpath=..")
    .dragTo(nav.getByRole("link", { name: "Chapter" }).locator("xpath=.."));
  await expect(writer.getByText("Moved.")).toBeVisible();
  await expect(treeItem(writer, "Chapter").getByRole("listitem", { name: "Appendix" })).toBeVisible();
  await nav
    .getByRole("link", { name: "Appendix" })
    .locator("xpath=..")
    .dragTo(writer.locator('[data-drop-before="Start here"]'));
  await expect(nav.getByRole("listitem").first()).toHaveAccessibleName("Appendix");
});

test("a page is copied with the pages below it", async () => {
  await writer.goto(`${pageUrl("start-here")}/organize`);
  await writer.getByLabel("Also copy the pages below it").check();
  await writer.getByRole("button", { name: "Copy page" }).click();
  await expect(writer.getByRole("heading", { name: "Copy of Start here" })).toBeVisible();
  await expect(writer.getByText("Copied from")).toBeVisible();
  await writer.goto(spaceUrl);
  await expect(treeItem(writer, "Copy of Start here").getByRole("listitem", { name: "Copy of Chapter" })).toBeVisible();
  await reader.goto(spaceUrl);
  await expect(treeItem(reader, "Copy of Start here")).toHaveCount(0);
});

test("a deleted page goes to the trash, its children move up, and it can be restored", async () => {
  await writer.goto(`${pageUrl("start-here")}/organize`);
  await expect(writer.getByRole("button", { name: "Move to trash" })).toHaveCount(0);
  await lead.goto(`${pageUrl("start-here")}/organize`);
  await lead.getByRole("button", { name: "Move to trash" }).click();
  await expect(lead.getByRole("heading", { name: "Handbook" })).toBeVisible();
  await expect(treeItem(lead, "Start here")).toHaveCount(0);
  await expect(treeItem(lead, "Chapter")).toBeVisible();
  await expectNotFound(reader, pageUrl("start-here"));
  await lead.goto(`${spaceUrl}/trash`);
  await lead.getByRole("listitem", { name: "Start here" }).getByRole("button", { name: "Restore" }).click();
  await expect(lead.getByRole("listitem", { name: "Start here" })).toHaveCount(0);
  await reader.goto(pageUrl("start-here"));
  await expect(reader.getByRole("heading", { name: "Start here" })).toBeVisible();
  expect((await writer.goto(`${spaceUrl}/trash`))!.status()).toBe(404);
});

test("a restricted page and its children vanish, and look like a missing page", async () => {
  await writer.goto(pageUrl("chapter"));
  await createPage(writer, "Section", "section text");
  await reader.goto(pageUrl("section"));
  await expect(reader.getByText("section text")).toBeVisible();

  await writer.goto(`${pageUrl("chapter")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();
  for (const person of [reader, lead]) {
    await expectNotFound(person, pageUrl("chapter"));
    await expectNotFound(person, pageUrl("section"));
    await person.goto(spaceUrl);
    await expect(treeItem(person, "Chapter")).toHaveCount(0);
  }
  const visible = async (slug: string) => {
    await reader.goto(pageUrl(slug));
    return reader.locator("main").innerText();
  };
  expect(await visible("section")).toBe(await visible("never-existed"));
});

test("access can be requested, with the same answer for a missing page", async () => {
  const answers: string[] = [];
  for (const slug of ["chapter", "never-existed"]) {
    await expectNotFound(reader, pageUrl(slug));
    await reader.getByLabel("Note (optional)").fill("May I read this?");
    await reader.getByRole("button", { name: "Request access" }).click();
    answers.push(await reader.getByRole("status").innerText());
  }
  expect(answers[0]).toBe(answers[1]);

  await writer.goto(pageUrl("chapter"));
  await expect(writer.getByText("Rae Reader (rae@example.com): May I read this?")).toBeVisible();
  await lead.goto(`${spaceUrl}/requests`);
  await expect(lead.getByText("a restricted page: May I read this?")).toBeVisible();
  await expect(lead.getByText("Chapter")).toHaveCount(0);
  await lead.getByRole("button", { name: "Dismiss request" }).click();
  await expect(lead.getByText("May I read this?")).toHaveCount(0);
});

test("a space admin removes a restriction they can't open, and the owner is told", async () => {
  await lead.goto(`${spaceUrl}/requests`);
  await expect(lead.getByText("Restricted page: view restriction")).toBeVisible();
  await lead.getByRole("button", { name: "Remove restriction" }).click();
  await expect(lead.getByText("Restricted page: view restriction")).toHaveCount(0);
  await reader.goto(pageUrl("section"));
  await expect(reader.getByText("section text")).toBeVisible();
  await writer.goto("/");
  await expect(writer.getByText("removed a restriction from a page you own")).toBeVisible();
});

test("an organization admin sees no pages without access", async () => {
  await expectNotFound(admin, pageUrl("start-here"));
  expect((await admin.goto(spaceUrl))!.status()).toBe(404);
});
