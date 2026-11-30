import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";
import { PNG, SVG } from "../helpers/sample-files";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let lead: Page; // SBU admin, so also the space's admin
let writer: Page;
let reader: Page; // From another SBU, with view only
let spaceUrl: string;

const run = (script: string, ...args: string[]) =>
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
    env: testWebProcessEnv("dev"),
    encoding: "utf8",
  });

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
const section = (page: Page, name: string) =>
  page.locator("section", { has: page.getByRole("heading", { name, level: 2, exact: true }) });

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

test.beforeAll(async ({ browser }) => {
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat9@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat9@example.com");
  for (const name of ["Checkers", "Visitors"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Checkers", "Lee Lead", "lee9@example.com");
  writer = await invite(browser, "Checkers", "Wyn Writer", "wyn9@example.com");
  reader = await invite(browser, "Visitors", "Ray Reader", "ray9@example.com");
  await openSbu(admin, "Checkers");
  await admin.getByRole("listitem", { name: "Lee Lead" }).getByRole("button", { name: "Make SBU administrator" }).click();
  await expect(admin.getByText("(lee9@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Checkers");
  await lead.getByLabel("Space name").fill("Ledger");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Ledger" }).click();
  await expect(lead.getByRole("heading", { name: "Ledger" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  await lead.getByRole("button", { name: "Give access to Visitors" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Visitors", exact: true })).toBeVisible();
});

test("a page is verified, shows its tag in search, then needs review and its owner is reminded", async () => {
  await create("Expense rules", "Receipts within thirty days.");
  await writer.getByRole("button", { name: "More actions" }).click();
  await writer.getByRole("link", { name: "Verify" }).click();
  await expect(writer.getByRole("heading", { name: "Verify", level: 1 })).toBeVisible();
  await writer.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(writer.getByText("Verified.", { exact: true })).toBeVisible();

  await reader.goto(pageUrl("expense-rules"));
  await expect(reader.getByText(/Verified by Wyn Writer/)).toBeVisible();
  await reader.getByRole("button", { name: "More actions" }).click();
  await expect(reader.getByRole("link", { name: "History" })).toBeVisible();
  await expect(reader.getByRole("link", { name: "Verify" })).toHaveCount(0);
  await reader.goto("/search?q=receipts&verified=verified");
  await expect(reader.getByRole("link", { name: "Expense rules" })).toBeVisible();
  await expect(reader.locator("[data-verification=verified]")).toBeVisible();
  await reader.goto("/search?q=receipts&verified=outdated");
  await expect(reader.getByText("Nothing found that you can view.")).toBeVisible();

  // Ten days before the date: the owner is reminded, and it waits for review on their home.
  run("tests/helpers/verification-dates.ts", "Expense rules", "10");
  const text = "Expense rules, which you own, is due for review. Verify it again or mark it Outdated";
  await expect(async () => {
    await writer.goto("/notifications");
    await expect(writer.getByRole("listitem", { name: text, exact: true })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 25_000 });
  await writer.goto("/");
  await expect(section(writer, "Awaiting my review").getByRole("link", { name: "Expense rules" })).toBeVisible();
  await reader.goto("/");
  await expect(section(reader, "Awaiting my review")).toContainText("No pages of yours are due for review.");

  // After the date it needs review, until marked Outdated.
  run("tests/helpers/verification-dates.ts", "Expense rules", "-1");
  await reader.goto(pageUrl("expense-rules"));
  await expect(reader.locator("[data-verification=needs_review]")).toBeVisible();
  await writer.goto(`${pageUrl("expense-rules")}/verify`);
  await writer.getByLabel("Reason, shown on the page (optional)").fill("Replaced by the travel policy.");
  await writer.getByRole("button", { name: "Mark Outdated" }).click();
  await expect(writer.getByText("Marked Outdated.", { exact: true })).toBeVisible();
  await reader.goto(pageUrl("expense-rules"));
  await expect(reader.locator("[data-verification=outdated]")).toBeVisible();
  await expect(reader.getByText("Why: Replaced by the travel policy.")).toBeVisible();
});

test("a task shows on home and My tasks, and leaves when the page is restricted", async () => {
  await create("Audit prep", "Steps:");
  await writer.goto(`${pageUrl("audit-prep")}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
  await writer.keyboard.press("ControlOrMeta+End");
  await writer.keyboard.press("Enter");
  await writer.keyboard.type("[ ] Gather invoices");
  await textOf(writer).getByText("Gather invoices", { exact: true }).click();
  await writer.getByLabel("Assign to").fill("Ray");
  await writer.getByRole("button", { name: "Find", exact: true }).click();
  await writer.getByRole("button", { name: "Ray Reader", exact: true }).click();
  await expect(writer.getByText("Assigned to Ray Reader")).toBeVisible();
  await publish(writer, "Audit prep");

  await reader.goto("/");
  await expect(section(reader, "My tasks")).toContainText("Gather invoices");
  await reader.goto("/tasks");
  await expect(reader.getByRole("heading", { name: "My tasks", level: 1 })).toBeVisible();
  await expect(reader.getByText("Gather invoices")).toBeVisible();
  // The reader can't edit, so there is no link to tick it.
  await expect(reader.getByRole("link", { name: "Edit to tick it" })).toHaveCount(0);
  await writer.goto("/tasks");
  await expect(writer.getByText("No open tasks.")).toBeVisible();

  await writer.goto(`${pageUrl("audit-prep")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();
  await reader.goto("/tasks");
  await expect(reader.getByText("No open tasks.")).toBeVisible();
  await reader.goto("/");
  await expect(section(reader, "My tasks")).toContainText("No open tasks.");
});

test("a person sets a title and photo, and others see them on the profile", async () => {
  await reader.goto("/account");
  await reader.getByLabel("Title, such as your role (optional)").fill("Records officer");
  await reader.getByRole("button", { name: "Save title" }).click();
  await expect(reader.getByText("Title saved.")).toBeVisible();
  await reader.getByLabel(/New photo/).setInputFiles({ name: "x.svg", mimeType: "image/svg+xml", buffer: SVG });
  await expect(reader.getByText("Use a PNG, JPEG or WebP image.")).toBeVisible();
  await reader.getByLabel(/New photo/).setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
  await expect(reader.getByText("Photo saved.")).toBeVisible();
  const profile = (await reader.getByRole("link", { name: "My profile" }).getAttribute("href"))!;

  // From a name in the history to that person's profile.
  await writer.goto(`${pageUrl("expense-rules")}/history`);
  await writer.getByRole("link", { name: "Wyn Writer" }).first().click();
  await expect(writer.getByRole("heading", { name: "Wyn Writer", level: 1 })).toBeVisible();
  await expect(writer.getByRole("link", { name: "Expense rules" })).toBeVisible();

  await writer.goto(profile);
  await expect(writer.getByRole("heading", { name: "Ray Reader", level: 1 })).toBeVisible();
  await expect(writer.getByText("Records officer")).toBeVisible();
  await expect(writer.getByText("ray9@example.com")).toHaveCount(0);
  const photo = writer.getByRole("img", { name: "Photo of Ray Reader" });
  await expect(photo).toBeVisible();
  const source = (await photo.getAttribute("src"))!;
  const response = await writer.request.get(source);
  expect(response.headers()["content-type"]).toBe("image/png");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  // Signed out, the photo isn't sent.
  const signedOut = await (await writer.context().browser()!.newContext()).newPage();
  expect((await signedOut.request.get(new URL(source, writer.url()).toString())).status()).toBe(401);
});

test("home lists my drafts, watched updates, recent items and favorites, and drops a page once restricted (12.1)", async () => {
  await create("Petty cash", "Kept in the blue tin.");
  await reader.goto(pageUrl("petty-cash"));
  await reader.getByRole("button", { name: "Watch", exact: true }).click();
  await expect(reader.getByRole("button", { name: "Stop watching" })).toBeVisible();
  await reader.getByRole("button", { name: "Add to favorites" }).click();
  await expect(reader.getByText("Added to your favorites.")).toBeVisible();

  // An unpublished change is the writer's draft, until it is published.
  await writer.goto(`${pageUrl("petty-cash")}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
  await writer.keyboard.press("Control+End");
  await writer.keyboard.type(" Count it on Fridays.");
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  // The collaboration process stores the draft a moment after it has the change.
  await expect(async () => {
    await writer.goto("/");
    await expect(section(writer, "My drafts").getByRole("link", { name: "Petty cash" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await writer.goto(`${pageUrl("petty-cash")}/edit`);
  await publish(writer, "Petty cash");
  await writer.goto("/");
  await expect(section(writer, "My drafts").getByRole("link", { name: "Petty cash" })).toHaveCount(0);

  await reader.goto("/");
  for (const name of ["Watched updates", "Recent", "Favorites"]) {
    await expect(section(reader, name).getByRole("link", { name: "Petty cash" })).toBeVisible();
  }

  await writer.goto(`${pageUrl("petty-cash")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();
  await reader.goto("/");
  for (const name of ["Watched updates", "Recent", "Favorites"]) {
    await expect(section(reader, name)).toBeVisible();
    await expect(section(reader, name).getByRole("link", { name: "Petty cash" })).toHaveCount(0);
  }
  await expect(reader.locator("main")).not.toContainText("Petty cash");
});
