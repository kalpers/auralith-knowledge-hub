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
  await writer.getByRole("button", { name: "More actions" }).click();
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

const save = async (page: Page) => {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByLabel("Page content")).toBeVisible();
};
const article = (page: Page) => page.getByLabel("Page content");
const insert = (page: Page, label: string) =>
  page.getByLabel("Insert", { exact: true }).and(page.locator("select")).selectOption(label);

async function newEditorPage(title: string) {
  await writer.goto(spaceUrl);
  await writer.getByLabel("Page title").fill(title);
  await writer.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
}

const backspace = async (page: Page, count: number) => {
  for (let done = 0; done < count; done += 1) await page.keyboard.press("Backspace");
};

/** As if copied from another program. */
async function paste(page: Page, html: string) {
  await textOf(page).evaluate((element, pasted) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", pasted);
    clipboardData.setData("text/plain", "plain");
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, html);
}

test("the slash menu and Markdown shortcuts work by keyboard alone", async () => {
  await newEditorPage("Blocks");
  await writer.keyboard.type("/warn");
  await expect(writer.getByRole("listbox").getByRole("option", { name: "Warning panel" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(writer.getByText("Insert: Warning panel, 1 of 1")).toBeAttached();
  await writer.keyboard.press("Enter");
  await writer.keyboard.type("Take care");
  await writer.keyboard.press("Control+End");
  await writer.keyboard.type("/zzz");
  await expect(writer.getByRole("listbox")).toHaveCount(0);
  await backspace(writer, 4);
  await writer.keyboard.type("/head");
  await expect(writer.getByRole("listbox")).toBeVisible();
  await writer.keyboard.press("Escape");
  await expect(writer.getByRole("listbox")).toHaveCount(0);
  await backspace(writer, 5);
  await writer.keyboard.type("## Heading here");
  await writer.keyboard.press("Enter");
  await writer.keyboard.type("[ ] a task");
  await writer.keyboard.press("Enter");
  await writer.keyboard.press("Enter");
  await writer.keyboard.type("``` ");
  await writer.keyboard.type("let x = 1;");
  await writer.getByLabel("Language").selectOption("javascript");
  await textOf(writer).click();
  await writer.keyboard.press("Control+/");
  await expect(writer.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await writer.keyboard.press("Escape");
  await expect(writer.getByRole("dialog")).toHaveCount(0);
  await save(writer);
  await reader.goto(pageUrl("blocks"));
  await expect(article(reader).getByRole("note", { name: "Warning" })).toContainText("Take care");
  await expect(
    article(reader).getByRole("heading", { name: "Heading here", level: 3 }),
  ).toBeVisible();
  await expect(article(reader).getByRole("checkbox", { name: "a task" })).not.toBeChecked();
  await expect(article(reader).locator(".hljs-keyword")).toHaveText("let");
});

test("colors, alignment, status labels, expands and columns are kept", async () => {
  await newEditorPage("Styles");
  await writer.keyboard.type("bright");
  await writer.keyboard.press("Shift+Home");
  // The browser tells the editor about the selection a moment later.
  await writer.waitForTimeout(300);
  await writer.getByLabel("Text color").selectOption("red");
  await writer.getByLabel("Highlight").selectOption("yellow");
  await writer.getByLabel("Alignment", { exact: true }).selectOption("center");
  await writer.keyboard.press("Control+End");
  await writer.keyboard.press("Enter");
  await insert(writer, "Status label");
  await writer.getByLabel("Status text").fill("In progress");
  await writer.getByLabel("Status color").selectOption("blue");
  await textOf(writer).click();
  await writer.keyboard.press("Control+End");
  await writer.keyboard.press("Enter");
  await insert(writer, "Expand");
  await writer.keyboard.type("hidden words");
  await writer.getByLabel("Expand title").fill("Details here");
  await textOf(writer).locator(":scope > p").last().click();
  await insert(writer, "Two columns");
  await writer.keyboard.type("left words");
  await writer.getByLabel("Column widths").selectOption("1-1-1");
  await expect(textOf(writer).locator("[data-column]")).toHaveCount(3);
  await writer.getByLabel("Column widths").selectOption("2-1");
  await expect(textOf(writer).locator("[data-column]")).toHaveCount(2);
  await save(writer);
  await reader.goto(pageUrl("styles"));
  await expect(article(reader).locator('[data-text-color="red"]')).toHaveText("bright");
  await expect(article(reader).locator('[data-highlight="yellow"]')).toHaveText("bright");
  await expect(article(reader).locator("p").first()).toHaveCSS("text-align", "center");
  await expect(article(reader).locator('.status-label[data-color="blue"]')).toHaveText(
    "In progress",
  );
  await expect(article(reader).getByText("hidden words")).toBeHidden();
  await article(reader).getByText("Details here").click();
  await expect(article(reader).getByText("hidden words")).toBeVisible();
  await expect(article(reader).locator('[data-layout="2-1"] [data-column]').first()).toHaveText(
    "left words",
  );
});

test("two people change one table, and a reader sorts it", async () => {
  await newEditorPage("Fruit");
  await insert(writer, "Table");
  for (const value of ["Name", "Count", "Note", "pear", "10", "", "apple", "9"]) {
    if (value) await writer.keyboard.type(value);
    await writer.keyboard.press("Tab");
  }
  await openEditor(lead, "fruit");
  await textOf(lead).locator("td").nth(2).click();
  await lead.keyboard.type("lead note");
  await expect(textOf(writer)).toContainText("lead note");
  await textOf(writer).locator("td").first().click();
  await writer.getByRole("button", { name: "Add row" }).click();
  await expect(textOf(lead).locator("tr")).toHaveCount(4);
  await textOf(writer).locator("td").nth(3).click();
  await writer.getByRole("button", { name: "Delete row" }).click();
  await expect(textOf(lead).locator("tr")).toHaveCount(3);
  await textOf(writer).locator("td").nth(1).click();
  await writer.getByRole("button", { name: "Sort up" }).click();
  await writer.getByLabel("Cell color").selectOption("green");
  await expect(textOf(lead).locator("tr").nth(1)).toContainText("apple");
  await lead.getByRole("button", { name: "Close" }).click();
  await expect(lead.getByRole("heading", { name: "Fruit", level: 1 })).toBeVisible();
  await expect(editing(writer, "Lee Lead")).toHaveCount(0);
  await save(writer);
  await reader.goto(pageUrl("fruit"));
  const rows = article(reader).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("apple");
  await article(reader).getByRole("button", { name: "Sort by Name" }).click();
  await article(reader).getByRole("button", { name: "Sort by Name" }).click();
  await expect(rows.first()).toContainText("pear");
  await expect(article(reader).getByRole("columnheader", { name: /Name/ })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await reader.reload();
  await expect(rows.first()).toContainText("apple");
});

test("people who can view the page are mentioned and given tasks", async () => {
  await newEditorPage("People");
  await writer.keyboard.type("Ask @Rae");
  // A reader can't view a page that was never published.
  await writer.waitForTimeout(1500);
  await expect(writer.getByRole("listbox").getByRole("option")).toHaveCount(0);
  await backspace(writer, 4);
  await save(writer);
  await openEditor(writer, "people");
  await typeAtEnd(writer, " @Rae");
  await writer.getByRole("listbox").getByRole("option", { name: "Rae Reader" }).click();
  await expect(textOf(writer).locator('.mention[data-name="Rae Reader"]')).toBeVisible();
  await writer.keyboard.press("Enter");
  await writer.keyboard.type("[ ] check it");
  await writer.getByLabel("Assign to").fill("Lee");
  await writer.getByRole("button", { name: "Find", exact: true }).click();
  await writer.getByRole("button", { name: "Lee Lead", exact: true }).click();
  await expect(writer.getByText("Assigned to Lee Lead")).toBeVisible();
  await writer.getByLabel("Due date").fill("2027-03-04");
  await textOf(writer).getByRole("checkbox").check();
  await save(writer);
  await reader.goto(pageUrl("people"));
  await expect(article(reader)).toContainText("@Rae Reader");
  await expect(article(reader)).toContainText("@Lee Lead");
  await expect(article(reader)).toContainText("Due 2027-03-04");
  await expect(article(reader).getByRole("checkbox")).toBeChecked();
  await expect(article(reader).getByRole("checkbox")).toBeDisabled();
});

test("embeds load only from allowed sites, and only when asked", async () => {
  const requests: string[] = [];
  reader.on("request", (request) => requests.push(request.url()));
  await reader.route("https://embed.example/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<p>embedded words</p><script>top.location = 'https://evil.example/'</script>",
    }),
  );
  await newEditorPage("Embeds");
  await insert(writer, "Embed");
  await writer.getByLabel("Embed address").fill("https://embed.example/video");
  await writer.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(writer.getByText("embeds are from allowed sites")).toBeVisible();
  await admin.goto("/admin/settings");
  await admin.getByLabel("Site name").fill("embed.example");
  await admin.getByRole("button", { name: "Add site" }).click();
  await expect(admin.getByRole("listitem", { name: "embed.example" })).toBeVisible();
  await save(writer);
  await reader.goto(pageUrl("embeds"));
  const show = article(reader).getByRole("button", { name: "Show content from embed.example" });
  await expect(show).toBeVisible();
  expect(requests.some((url) => url.includes("embed.example"))).toBe(false);
  await show.click();
  await expect(reader.frameLocator("iframe").getByText("embedded words")).toBeVisible();
  await reader.waitForTimeout(500);
  await expect(reader).toHaveURL(pageUrl("embeds"));
  await admin
    .getByRole("listitem", { name: "embed.example" })
    .getByRole("button", { name: "Remove site" })
    .click();
  await expect(admin.getByRole("listitem", { name: "embed.example" })).toHaveCount(0);
  await reader.reload();
  await expect(
    article(reader).getByRole("link", { name: "https://embed.example/video" }),
  ).toBeVisible();
  await expect(show).toHaveCount(0);
});

test("diagrams are images, faulty ones show their text, and hostile ones run nothing", async () => {
  const dialogs: string[] = [];
  reader.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await newEditorPage("Diagrams");
  await insert(writer, "Diagram");
  await writer.getByRole("textbox", { name: "Diagram text" }).fill("flowchart LR\n  A[One] --> B[Two]");
  await writer.getByLabel("Description for people").fill("One leads to two");
  await expect(writer.getByRole("img", { name: "One leads to two" })).toBeVisible({
    timeout: 30_000,
  });
  for (const code of [
    "this is not a diagram",
    "%%{init: {'securityLevel': 'loose', 'htmlLabels': true, 'flowchart': {'htmlLabels': true}}}%%\nflowchart LR\n  A[\"<img src=x onerror=alert(1)>\"] --> B\n  click B href \"javascript:alert(2)\"\n  click A call alert(3)",
  ]) {
    await textOf(writer).locator(":scope > p").last().click();
    await insert(writer, "Diagram");
    await writer.getByRole("textbox", { name: "Diagram text" }).fill(code);
  }
  await save(writer);
  await reader.goto(pageUrl("diagrams"));
  await expect(article(reader).getByRole("img", { name: "One leads to two" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(article(reader).getByText("This diagram can't be drawn.").first()).toBeVisible();
  await expect(article(reader).getByText("this is not a diagram")).toBeVisible();
  await reader.waitForTimeout(1500);
  expect(dialogs).toEqual([]);
  await expect(article(reader).locator("svg, script, a")).toHaveCount(0);
  // Nothing used while drawing is left in the page.
  await expect(reader.locator("[id^=ddiagram], [id^=diagram-]")).toHaveCount(0);
});

test("only pages with a diagram load the code that draws them", async () => {
  const scriptBytes = async (slug: string) => {
    const page = await reader.context().newPage();
    let bytes = 0;
    page.on("response", async (response) => {
      if (response.request().resourceType() !== "script") return;
      bytes += (await response.body().catch(() => Buffer.alloc(0))).length;
    });
    await page.goto(pageUrl(slug));
    await page.waitForLoadState("networkidle");
    await page.close();
    return bytes;
  };
  const [without, withDiagram] = [await scriptBytes("blocks"), await scriptBytes("diagrams")];
  console.log(`Scripts: ${without} bytes without a diagram, ${withDiagram} with`);
  expect(withDiagram).toBeGreaterThan(without + 300_000);
});

test("pasting keeps what the editor knows from Word, Google Docs and Confluence", async () => {
  await newEditorPage("Pasted");
  await paste(
    writer,
    `<html xmlns:o="x"><body><h5>Word heading</h5>
    <p class=MsoNormal><b>Bold</b> <span style="font-family:Comic Sans;color:red" onclick="alert(1)">styled</span></p>
    <p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>1.<span>&nbsp;</span></span>First</p>
    <p class=MsoListParagraph style='mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>·</span>Inner</p>
    <p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>2.</span>Second</p>
    <table><tr><td>cell <a href="https://example.com/x">link</a></td><td colspan=2>wide</td></tr></table>
    <img src="https://tracker.example/p.gif"><img src="file:///c:/x.png"><script>alert(1)</script><p>end</p></body></html>`,
  );
  await expect(writer.getByText("2 images were left out.")).toBeVisible();
  await paste(
    writer,
    `<b style="font-weight:normal;" id="docs-internal-guid-1"><p>x</p><p><span style="font-weight:400">plain words</span> <span style="font-weight:700">strong words</span></p><p><a href="javascript:alert(1)">bad link</a></p></b>`,
  );
  await paste(
    writer,
    `<p>y</p><div class="confluence-information-macro confluence-information-macro-warning"><span class="confluence-information-macro-icon">!</span><div class="confluence-information-macro-body"><p>macro words</p></div></div>
    <ul class="inline-task-list"><li class="checked" data-inline-task-id="1">done thing</li><li data-inline-task-id="2">open thing</li></ul>
    <div class="code panel"><div class="codeContent"><div class="line">line one</div><div class="line">line two</div></div></div><p><span class="status-macro aui-lozenge aui-lozenge-success">SHIPPED</span></p>`,
  );
  const text = textOf(writer);
  await expect(text.locator("h4")).toHaveText("Word heading");
  await expect(text.locator("ol > li").first()).toContainText("First");
  await expect(text.locator("ol > li ul > li")).toHaveText("Inner");
  await expect(text.locator('td[colspan="2"]')).toHaveText("wide");
  await expect(text.locator("strong", { hasText: "strong words" })).toBeVisible();
  await expect(text.locator("strong", { hasText: "plain words" })).toHaveCount(0);
  await expect(text.locator('[data-panel="error"]')).toContainText("macro words");
  await expect(text.locator('li[data-checked="true"]')).toContainText("done thing");
  await expect(text.locator("pre")).toContainText("line one\nline two");
  await expect(text.locator('[data-status="SHIPPED"]')).toBeVisible();
  await expect(
    text.locator("img:not(.ProseMirror-separator), script, [onclick], [style*=Comic]"),
  ).toHaveCount(0);
  await writer.getByRole("button", { name: "Markdown" }).click();
  await writer
    .getByRole("textbox", { name: "Markdown" })
    .fill("# From Markdown\n\n| A | B |\n|---|---|\n| 1 | 2 |");
  await writer.getByRole("button", { name: "Insert text" }).click();
  await expect(text.locator("h1")).toHaveText("From Markdown");
  await save(writer);
  await reader.goto(pageUrl("pasted"));
  await expect(article(reader).getByText("bad link")).toBeVisible();
  await expect(article(reader).getByRole("link", { name: "bad link" })).toHaveCount(0);
  await expect(article(reader).getByRole("heading", { name: "From Markdown" })).toBeVisible();
});

test("pasting from Word keeps bold, titles, colors, highlights and alignment", async () => {
  await newEditorPage("From Word");
  await paste(
    writer,
    `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{font-family:Calibri}</style></head><body lang=EN-US>
    <p class=MsoTitle>Report title<o:p></o:p></p><p class=MsoSubtitle>Report subtitle</p>
    <h1><span style='mso-fareast-font-family:"Times New Roman"'>Part one<o:p></o:p></span></h1>
    <p class=MsoNormal><b style='mso-bidi-font-weight:normal'>Word bold</b>, <i style='mso-bidi-font-style:normal'>Word italic</i>, <u>Word underline</u>, <s>Word strike</s></p>
    <p class=MsoNormal><span style='color:#C00000'>Word red</span> <span style='color:black'>Word black</span> <span style='background:yellow;mso-highlight:yellow'>Word highlight</span> <b style='mso-bidi-font-weight:normal'><span style='font-size:20.0pt;color:#0070C0'>Word both</span></b></p>
    <p class=MsoNormal align=center style='text-align:center'>Word centered</p>
    <table class=MsoTableGrid border=1><tr><td style='border:solid windowtext 1.0pt;background:#FFE699'><p class=MsoNormal><b style='mso-bidi-font-weight:normal'>Word cell</b></p></td></tr></table>
    <p role="heading" aria-level="2"><span style="font-weight:bold">Online heading</span></p><p>end</p></body></html>`,
  );
  const text = textOf(writer);
  await expect(text.locator("strong", { hasText: "Word bold" })).toBeVisible();
  await expect(text.locator("em", { hasText: "Word italic" })).toBeVisible();
  await expect(text.locator("u", { hasText: "Word underline" })).toBeVisible();
  await expect(text.locator("s", { hasText: "Word strike" })).toBeVisible();
  await expect(text.locator("strong", { hasText: "Word cell" })).toBeVisible();
  await expect(text.locator("h1")).toHaveText(["Report title", "Part one"]);
  await expect(text.locator("h2")).toHaveText(["Report subtitle", "Online heading"]);
  await expect(text.locator('[data-text-color="red"]')).toHaveText("Word red");
  await expect(text.locator('[data-highlight="yellow"]')).toHaveText("Word highlight");
  await expect(text.locator('strong [data-text-color="blue"], [data-text-color="blue"] strong')).toHaveText("Word both");
  await expect(text.locator("[data-text-color]", { hasText: "Word black" })).toHaveCount(0);
  await expect(text.locator("p", { hasText: "Word centered" })).toHaveCSS("text-align", "center");
  await expect(text.locator('td[data-cell-color="yellow"]')).toContainText("Word cell");
  await save(writer);
});

test("copying inside the editor keeps everything, and gives tasks new IDs", async () => {
  await openEditor(writer, "styles");
  const before = await textOf(writer).locator("[data-text-color], [data-status], [data-expand], [data-layout]").count();
  await textOf(writer).click();
  await writer.keyboard.press("Control+a");
  await writer.keyboard.press("Control+c");
  await writer.keyboard.press("ArrowRight");
  await writer.keyboard.press("Control+v");
  await expect(
    textOf(writer).locator("[data-text-color], [data-status], [data-expand], [data-layout]"),
  ).toHaveCount(before * 2);
  await expect(textOf(writer).locator('[data-status="In progress"][data-color="blue"]')).toHaveCount(2);
  await expect(textOf(writer).locator('[data-expand="Details here"]')).toHaveCount(2);
  await openEditor(writer, "people");
  const ids = () =>
    textOf(writer)
      .locator("li[data-id]")
      .evaluateAll((items) => items.map((item) => item.getAttribute("data-id")));
  expect(await ids()).toHaveLength(1);
  await textOf(writer).click();
  await writer.keyboard.press("Control+a");
  await writer.keyboard.press("Control+c");
  await writer.keyboard.press("ArrowRight");
  await writer.keyboard.press("Control+v");
  await expect(textOf(writer).locator("li[data-id]")).toHaveCount(2);
  expect(new Set(await ids()).size).toBe(2);
});

test("emoji are inserted by name and from the picker", async () => {
  await newEditorPage("Emoji");
  await writer.keyboard.type("go :rocket");
  await writer.getByRole("listbox").getByRole("option", { name: /🚀/ }).first().click();
  await writer.getByRole("button", { name: "Emoji", exact: true }).click();
  await writer.getByLabel("Search emoji").fill("tada");
  await writer.getByRole("dialog").getByText("🎉").click();
  await expect(textOf(writer)).toContainText("go 🚀🎉");
  await save(writer);
});

test("phones have basic editing, and everything can be read", async ({ browser }) => {
  const context = await browser.newContext({
    storageState: await writer.context().storageState(),
    viewport: { width: 390, height: 800 },
  });
  const page = await context.newPage();
  await openEditor(page, "people");
  await expect(page.getByRole("button", { name: "Bold" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Markdown" })).toBeHidden();
  await typeAtEnd(page, " /");
  await expect(page.getByRole("listbox").getByRole("option", { name: "Task list" })).toBeVisible();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Table" })).toHaveCount(0);
  await page.goto(pageUrl("fruit"));
  await expect(article(page).getByRole("table")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await context.close();
});

test("an old editor is asked to reload", async ({ browser }) => {
  const context = await browser.newContext({ storageState: await writer.context().storageState() });
  const page = await context.newPage();
  await page.route("**/api/collaboration/token", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue({ postData: JSON.stringify({ ...body, schemaVersion: 1 }) });
  });
  await page.goto(`${pageUrl("blocks")}/edit`);
  await expect(page.getByText("This page needs a newer editor.")).toBeVisible();
  await expect(textOf(page)).toHaveCount(0);
  await context.close();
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
  // The trash list, not the space sidebar's tree (Phase 16).
  const trash = lead.getByRole("main");
  await trash.getByRole("listitem", { name: "Start here" }).getByRole("button", { name: "Restore" }).click();
  await expect(trash.getByRole("listitem", { name: "Start here" })).toHaveCount(0);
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
  // The requests list, apart from the space sidebar's tree (Phase 16).
  await expect(lead.getByRole("main").getByText("Chapter")).toHaveCount(0);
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
  await writer.goto("/notifications");
  await expect(writer.getByText(/removed a restriction from Chapter, so more people may view or edit it/)).toBeVisible();
});

test("an organization admin sees no pages without access", async () => {
  await expectNotFound(admin, pageUrl("start-here"));
  expect((await admin.goto(spaceUrl))!.status()).toBe(404);
});
