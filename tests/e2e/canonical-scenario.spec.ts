import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { unzipSync } from "fflate";

import { testWebProcessEnv } from "../../src/config/tooling-env";
import { pdfText } from "../helpers/pdf-text";

/**
 * The canonical scenario of README.md 10, in order, on the screens (Phase 18 D14). The only step
 * not done on a screen is the passing of the valid-to date.
 */

const PASSWORD = "correct horse battery";

// One story, each step building on the one before.
test.describe.configure({ mode: "serial", retries: 0 });
// Under `next dev`, each screen compiles the first time it opens.
test.setTimeout(240_000);

let olga: Page; // organization admin
let sara: Page; // admin of SBU Atlas
let edie: Page; // editor in Atlas
let felix: Page; // second editor in Atlas, who loses access
let rita: Page; // reader in Atlas
let bram: Page; // admin of SBU Borealis
let bea: Page; // member of Borealis
let guideUrl: string; // Atlas's space
let harborUrl: string; // Borealis's space

const pageUrl = (space: string, slug: string) => `${space}/pages/${slug}`;
const textOf = (page: Page) => page.getByRole("textbox", { name: "Page text" });
const editing = (page: Page, name: string) =>
  page.getByRole("list", { name: "Editing now" }).getByRole("listitem", { name, exact: true });
const treeItem = (page: Page, title: string) =>
  page.getByRole("navigation", { name: "Pages" }).getByRole("listitem", { name: title, exact: true });
const content = (page: Page) => page.getByRole("article");
const notice = (page: Page, text: string) => page.getByRole("listitem", { name: text, exact: true });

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
  await openSbu(olga, sbu);
  const form = olga.locator("form", { has: olga.getByRole("button", { name: "Add or invite" }) });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByRole("button", { name: "Add or invite" }).click();
  const link = await olga.getByLabel("Link", { exact: true }).inputValue();
  const page = await acceptAndSignIn(browser, link, email);
  if (makeAdmin) {
    await openSbu(olga, sbu);
    await olga.getByRole("listitem", { name }).getByRole("button", { name: "Make SBU administrator" }).click();
    await expect(olga.getByText(`(${email}), admin, active`)).toBeVisible();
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

/** Gives one person direct access to a space, with the permissions named. */
async function giveAccess(admin: Page, spaceUrl: string, find: string, name: string, ...permissions: string[]) {
  await admin.goto(`${spaceUrl}/settings`);
  await admin.getByLabel("Find a person by name or email").fill(find);
  await admin.getByRole("button", { name: "Find", exact: true }).click();
  const give = admin.getByRole("listitem", { name: new RegExp(`Give access: ${name}`) });
  for (const permission of permissions) await give.getByLabel(permission).check();
  await give.getByRole("button", { name: /Give access/ }).click();
  await expect(admin.getByRole("listitem", { name: `Access: ${name}`, exact: true })).toBeVisible();
}

async function openEditor(page: Page, url: string) {
  await page.goto(`${url}/edit`);
  // `next dev` compiles the editor the first time it opens.
  await expect(textOf(page)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("All changes saved.")).toBeVisible();
}

/** Types a one-word slash command on a new line at the end and picks the first match. */
async function insert(page: Page, word: string) {
  await textOf(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`/${word}`);
  await expect(page.getByRole("listbox", { name: "Insert" })).toBeVisible();
  await page.keyboard.press("Enter");
}

/** Publishes from the editor, past the warning if someone else is editing (4.7). */
async function publish(page: Page, title: string) {
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const anyway = page.getByRole("button", { name: "Publish anyway" });
  const heading = page.getByRole("heading", { name: title, level: 1 });
  await expect(anyway.or(heading)).toBeVisible();
  if (await anyway.isVisible()) await anyway.click();
  await expect(heading).toBeVisible();
}

/** The worker delivers every 5 seconds. */
async function expectNotice(page: Page, text: string) {
  await expect(async () => {
    await page.goto("/notifications");
    await expect(notice(page, text)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

async function search(page: Page, words: string) {
  await page.getByRole("search").getByLabel("Search").fill(words);
  await page.getByRole("search").getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function exportTree(page: Page, format: "PDF" | "Markdown") {
  const dialog = page.getByRole("dialog", { name: "Export" });
  if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Export options" }).click();
  await page.getByLabel("This page and the pages below it").check();
  await page.getByRole("combobox", { name: "Format" }).selectOption({ label: format });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  return readFileSync((await (await download).path())!);
}

async function expectNotFound(page: Page, url: string) {
  expect((await page.goto(url))!.status()).toBe(404);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "olga.cs@example.com", "--name", "Olga Owens");
  olga = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "olga.cs@example.com");
  for (const name of ["Atlas", "Borealis"]) {
    await olga.goto("/sbus");
    await olga.getByLabel("Name").fill(name);
    await olga.getByRole("button", { name: "Create SBU" }).click();
    await expect(olga.getByRole("link", { name, exact: true })).toBeVisible();
  }
  sara = await invite(browser, "Atlas", "Sara Stone", "sara.cs@example.com", true);
  edie = await invite(browser, "Atlas", "Edie Ember", "edie.cs@example.com");
  felix = await invite(browser, "Atlas", "Felix Frost", "felix.cs@example.com");
  rita = await invite(browser, "Atlas", "Rita Reed", "rita.cs@example.com");
  bram = await invite(browser, "Borealis", "Bram Bloom", "bram.cs@example.com", true);
  bea = await invite(browser, "Borealis", "Bea Birch", "bea.cs@example.com");
});

test("1. an SBU admin creates a space", async () => {
  guideUrl = await createSpace(sara, "Atlas", "Field guide");
  // Its SBU's members can open it at once.
  await rita.goto(guideUrl);
  await expect(rita.getByRole("heading", { name: "Field guide", level: 1 })).toBeVisible();
  await expectNotFound(bea, guideUrl);
});

test("2. two editors write a page together and see each other's initials; one publishes", async () => {
  await edie.goto(guideUrl);
  await edie.getByLabel("Page title").fill("Trail map");
  await edie.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(edie)).toBeVisible({ timeout: 60_000 });
  await openEditor(felix, pageUrl(guideUrl, "trail-map"));

  await expect(editing(edie, "Felix Frost")).toContainText("FF");
  await expect(editing(felix, "Edie Ember")).toContainText("EE");
  await textOf(edie).click();
  await edie.keyboard.type("The north path follows the quarry ridge. ");
  await textOf(felix).click();
  await felix.keyboard.press("Control+End");
  await felix.keyboard.type(" Bring water past the marshwillow bridge.");
  await expect(textOf(edie)).toContainText("marshwillow");
  await expect(textOf(felix)).toContainText("quarry ridge");

  await publish(edie, "Trail map");
  await expect(content(edie)).toContainText("marshwillow");
  await felix.goto(pageUrl(guideUrl, "trail-map"));
});

test("3. a reader in the SBU finds it by search and comments; the editor is notified", async () => {
  await rita.goto("/");
  await search(rita, "marshwillow");
  await rita.getByRole("link", { name: "Trail map" }).click();
  await expect(rita.getByRole("heading", { name: "Trail map", level: 1 })).toBeVisible();
  await rita.getByRole("textbox", { name: "New comment", exact: true }).click();
  await rita.keyboard.type("Is the north path open in winter?");
  await rita.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(rita.getByRole("article", { name: "Comment by Rita Reed" })).toBeVisible();
  await expectNotice(edie, "Rita Reed commented on Trail map");
});

test("4. a restricted child page disappears from the reader's tree, search, macros, notifications and export", async () => {
  // Rita watches the space, and may export it.
  await rita.goto(guideUrl);
  await rita.getByRole("button", { name: "Watch this space" }).click();
  await expect(rita.getByRole("button", { name: "Stop watching this space" })).toBeVisible();
  await giveAccess(sara, guideUrl, "rita.cs@", "Rita Reed", "Export");

  // An open child, so the tree can be exported, and the child to restrict, shown on its parent
  // by the child pages and include page macros.
  await edie.goto(pageUrl(guideUrl, "trail-map"));
  await edie.getByLabel("Page title").fill("Water points");
  await edie.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(edie)).toBeVisible();
  await textOf(edie).click();
  await edie.keyboard.type("Fill up at the cedarfall spring.");
  await publish(edie, "Water points");
  await edie.goto(pageUrl(guideUrl, "trail-map"));
  await edie.getByLabel("Page title").fill("Ranger notes");
  await edie.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(edie)).toBeVisible();
  await textOf(edie).click();
  await edie.keyboard.type("The gate code is kept by the duskbramble hut.");
  await publish(edie, "Ranger notes");
  await openEditor(edie, pageUrl(guideUrl, "trail-map"));
  await insert(edie, "child");
  await expect(edie.getByRole("group", { name: "Child pages" })).toBeVisible();
  await insert(edie, "include");
  const include = edie.getByRole("group", { name: "Include page" });
  await include.getByLabel("Page to include").fill("Ranger");
  await include.getByRole("button", { name: "Find page" }).click();
  await include.getByRole("button", { name: /^Ranger notes/ }).click();
  await expect(include.getByRole("status").first()).toHaveText("Shows Ranger notes");
  await publish(edie, "Trail map");

  // Before the restriction, Rita sees it everywhere.
  await expectNotice(rita, "Edie Ember published changes to Ranger notes");
  await rita.goto(pageUrl(guideUrl, "trail-map"));
  await expect(treeItem(rita, "Ranger notes")).toBeVisible();
  await expect(content(rita).getByRole("region", { name: "Child pages" }).getByRole("link", { name: "Ranger notes" })).toBeVisible();
  await expect(content(rita).getByRole("region", { name: "Include page" })).toContainText("duskbramble");

  await edie.goto(`${pageUrl(guideUrl, "ranger-notes")}/restrictions`);
  await edie.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(edie.getByText("Restriction saved.")).toBeVisible();

  // Tree and macros.
  await rita.goto(pageUrl(guideUrl, "trail-map"));
  await expect(treeItem(rita, "Trail map")).toBeVisible();
  await expect(treeItem(rita, "Ranger notes")).toHaveCount(0);
  await expect(content(rita).getByRole("region", { name: "Child pages" }).getByRole("link", { name: "Ranger notes" })).toHaveCount(0);
  await expect(content(rita).getByRole("region", { name: "Include page" })).toHaveText("Not found or no access");
  await expect(rita.locator("body")).not.toContainText("duskbramble");
  await expectNotFound(rita, pageUrl(guideUrl, "ranger-notes"));
  // Search.
  await rita.goto("/");
  await search(rita, "duskbramble");
  await expect(rita.getByText("Nothing found that you can view.")).toBeVisible();
  // Notifications: the earlier one is gone, and a new publish tells her nothing.
  await openEditor(edie, pageUrl(guideUrl, "ranger-notes"));
  await textOf(edie).click();
  await edie.keyboard.press("Control+End");
  await edie.keyboard.type(" Changed after the restriction.");
  await publish(edie, "Ranger notes");
  await rita.goto("/notifications");
  await expect(rita.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  await expect(rita.locator("main")).not.toContainText("Ranger notes");
  // Export, in both formats.
  await rita.goto(pageUrl(guideUrl, "trail-map"));
  // A tree in Markdown is a ZIP of one file per page.
  const entries = unzipSync(new Uint8Array(await exportTree(rita, "Markdown")));
  expect(Object.keys(entries).sort()).toEqual(["Trail map.md", "Trail map/Water points.md"]);
  const markdown = Object.values(entries).map((bytes) => Buffer.from(bytes).toString("utf8")).join(" ");
  expect(markdown).toContain("marshwillow");
  expect(markdown).toContain("cedarfall");
  expect(markdown).not.toContain("duskbramble");
  expect(markdown).not.toContain("Ranger notes");
  const pdf = (await pdfText(await exportTree(rita, "PDF"))).join(" ");
  expect(pdf).toContain("marshwillow");
  expect(pdf).toContain("cedarfall");
  expect(pdf).not.toContain("duskbramble");
  expect(pdf).not.toContain("Ranger notes");
  // A second notice after the restricted publish would have been delivered by now.
  await rita.goto("/notifications");
  await expect(rita.locator("main")).not.toContainText("Ranger notes");
});

test("5. an editor loses access mid-edit and is disconnected", async () => {
  await openEditor(felix, pageUrl(guideUrl, "trail-map"));
  await openEditor(edie, pageUrl(guideUrl, "trail-map"));
  await expect(editing(edie, "Felix Frost")).toBeVisible();

  await openSbu(sara, "Atlas");
  await sara.getByRole("listitem", { name: "Felix Frost" }).getByRole("link", { name: "Review or remove" }).click();
  await sara.getByRole("button", { name: "Remove from SBU" }).click();
  await expect(sara.getByText("Removed from the SBU.")).toBeVisible();

  await expect(felix.getByText("You can't edit this page now. Changes not yet received are only here.")).toBeVisible({ timeout: 20_000 });
  await expect(editing(edie, "Felix Frost")).toHaveCount(0);
  // Anything typed now stays in Felix's browser.
  await textOf(felix).click({ force: true }).catch(() => undefined);
  await felix.keyboard.type("lateedit").catch(() => undefined);
  await openEditor(edie, pageUrl(guideUrl, "trail-map"));
  await expect(textOf(edie)).not.toContainText("lateedit");
  await expectNotFound(felix, pageUrl(guideUrl, "trail-map"));
});

test("6. the page is verified, its date passes and it shows Needs review", async () => {
  await edie.goto(pageUrl(guideUrl, "trail-map"));
  await edie.getByRole("button", { name: "More actions" }).click();
  await edie.getByRole("link", { name: "Verify" }).click();
  await expect(edie.getByRole("heading", { name: "Verify", level: 1 })).toBeVisible();
  await edie.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(edie.getByText("Verified.", { exact: true })).toBeVisible();
  await rita.goto(pageUrl(guideUrl, "trail-map"));
  await expect(rita.locator("[data-verification=verified]")).toBeVisible();

  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/helpers/verification-dates.ts", "Trail map", "-1"], {
    env: testWebProcessEnv("dev"),
  });
  await rita.goto(pageUrl(guideUrl, "trail-map"));
  await expect(rita.locator("[data-verification=needs_review]")).toHaveText("Needs review");
});

test("7. it moves to a space in another SBU and its restrictions stay", async () => {
  harborUrl = await createSpace(bram, "Borealis", "Harbor log");
  await giveAccess(bram, harborUrl, "edie.cs@", "Edie Ember", "Create and edit");
  // Moving out of a space takes delete there (Phase 14). Sara can't move it herself: she can't
  // view the restricted child (2.10).
  await giveAccess(sara, guideUrl, "edie.cs@", "Edie Ember", "Delete");

  await edie.goto(`${pageUrl(guideUrl, "trail-map")}/organize`);
  await edie.getByRole("combobox", { name: /^Space/ }).selectOption({ label: "Harbor log (Borealis)" });
  await edie.getByRole("button", { name: "Choose space" }).click();
  await expect(edie.getByText("This page and the 2 pages below it move.")).toBeVisible();
  await edie.getByRole("button", { name: "Move to this space" }).click();
  await expect(edie).toHaveURL(new RegExp(`${harborUrl}/pages/trail-map$`));

  // Borealis's member and admin see the page, not the restricted child.
  for (const person of [bea, bram]) {
    await person.goto(pageUrl(harborUrl, "trail-map"));
    await expect(person.getByRole("heading", { name: "Trail map", level: 1 })).toBeVisible();
    await expect(treeItem(person, "Ranger notes")).toHaveCount(0);
    await expectNotFound(person, pageUrl(harborUrl, "ranger-notes"));
  }
  // Edie, in the restriction, still opens it.
  await edie.goto(pageUrl(harborUrl, "ranger-notes"));
  await expect(edie.getByRole("heading", { name: "Ranger notes", level: 1 })).toBeVisible();
  // Rita, in Atlas only, no longer sees either.
  await expectNotFound(rita, pageUrl(harborUrl, "trail-map"));
  await expectNotFound(rita, pageUrl(guideUrl, "trail-map"));
});

test("8. the audit log shows each permission change", async () => {
  const rows = async (kind: string, label: RegExp) => {
    await olga.goto(`/admin/audit?kind=${kind}`);
    return olga.getByRole("row", { name: label });
  };
  // Rita's export and Edie's delete, given by Sara, and Edie's access to Harbor log, given by Bram.
  await expect(await rows("spaces", /Space access changed.*Sara Stone.*Rita Reed/)).toHaveCount(1);
  await expect(await rows("spaces", /Space access changed.*Sara Stone.*Edie Ember/)).toHaveCount(1);
  await expect(await rows("spaces", /Space access changed.*Bram Bloom.*Edie Ember/)).toHaveCount(1);
  // The restriction on Ranger notes, and the move that kept it.
  await expect(await rows("pages", /Page restriction set.*Edie Ember/)).toHaveCount(1);
  await expect((await rows("pages", /Page moved.*Edie Ember/)).first()).toBeVisible();
  // Felix's removal from Atlas, and both SBU admins made.
  await expect(await rows("sbus", /Removed from an SBU.*Sara Stone.*Felix Frost/)).toHaveCount(1);
  await expect(await rows("sbus", /Made an SBU admin.*Olga Owens/)).toHaveCount(2);
  // A restricted title is hidden from the admin, who can't view the page.
  await olga.goto("/admin/audit?kind=pages");
  await expect(olga.getByRole("main")).not.toContainText("Ranger notes");
});
