import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";
import { hydrated } from "../helpers/hydrated";
import { PNG } from "../helpers/sample-files";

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
const article = (page: Page) => page.getByLabel("Page content");
const comparison = (page: Page) => page.getByRole("article", { name: "Comparison" });
const listed = (page: Page, number: number) =>
  page.getByRole("listitem", { name: `Version ${number}`, exact: true });

async function publish(page: Page, title: string, note = "") {
  await expect(page.getByText("All changes saved.")).toBeVisible();
  if (note) await page.getByLabel("What changed (optional)").fill(note);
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

/** Replaces all the text, and leaves the editor open. */
async function rewrite(page: Page, slug: string, text: string) {
  await page.goto(`${pageUrl(slug)}/edit`);
  await expect(textOf(page)).toBeVisible();
  await textOf(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
}

async function expectNotFound(page: Page, url: string) {
  const response = await page.goto(url);
  expect(response!.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found or no access" })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat4@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat4@example.com");
  for (const name of ["Historians", "History readers"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Historians", "Lee Lead", "lee4@example.com");
  writer = await invite(browser, "Historians", "Wren Writer", "wren4@example.com");
  reader = await invite(browser, "History readers", "Rae Reader", "rae4@example.com");
  await openSbu(admin, "Historians");
  await admin
    .getByRole("listitem", { name: "Lee Lead" })
    .getByRole("button", { name: "Make SBU administrator" })
    .click();
  await expect(admin.getByText("(lee4@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Historians");
  await lead.getByLabel("Space name").fill("Chronicles");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Chronicles" }).click();
  await expect(lead.getByRole("heading", { name: "Chronicles" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  await lead.getByRole("button", { name: "Give access to History readers" }).click();
  await expect(
    lead.getByRole("listitem", { name: "Access: History readers", exact: true }),
  ).toBeVisible();
});

test("a reader sees who published what and why, and reads an old version", async () => {
  await create("Plan", "We meet on Monday");
  await rewrite(writer, "plan", "We meet on Friday");
  await publish(writer, "Plan", "The day moved");

  await reader.goto(pageUrl("plan"));
  await reader.getByRole("button", { name: "More actions" }).click();
  await reader.getByRole("link", { name: "History" }).click();
  await expect(reader.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(listed(reader, 2)).toContainText("(current)");
  await expect(listed(reader, 2)).toContainText("The day moved");
  await expect(listed(reader, 2)).toContainText("Contributors: Wren Writer");
  await expect(listed(reader, 1)).toContainText("by Wren Writer");
  await expect(reader.getByRole("checkbox")).toHaveCount(0);
  await expect(reader.getByRole("button", { name: "Remove chosen versions" })).toHaveCount(0);

  await listed(reader, 1).getByRole("link", { name: "Version 1" }).click();
  await expect(reader.getByText("This is version 1. It is not the current one.")).toBeVisible();
  await expect(article(reader)).toContainText("We meet on Monday");
  await expect(reader.getByRole("button", { name: "Restore this version" })).toHaveCount(0);
});

test("two versions are compared, and changes are reached by keyboard", async () => {
  await rewrite(writer, "plan", "We meet on Friday at noon");
  await textOf(writer).press("Enter");
  await writer.keyboard.type("Bring a pen");
  await publish(writer, "Plan");

  await reader.goto(`${pageUrl("plan")}/history`);
  await reader.getByLabel("Compare from version 3").check();
  await reader.getByLabel("Compare to version 1").check();
  await reader.getByRole("button", { name: "Compare" }).click();
  await expect(reader.getByRole("heading", { name: "Versions 1 and 3" })).toBeVisible();
  const result = comparison(reader);
  await expect(result.locator("del")).toHaveText(/Monday/);
  await expect(result.locator("ins").first()).toContainText("Friday");
  await expect(result.locator("ins.change-block")).toContainText("AddedBring a pen");
  await expect(result).toContainText("We meet on");

  await hydrated(reader.getByRole("button", { name: "Next change" }));
  await reader.getByRole("button", { name: "Next change" }).focus();
  await reader.keyboard.press("Enter");
  await expect(reader.getByText("Change 1 of 3")).toBeVisible();
  await expect(result.locator("[data-here]")).toBeFocused();
  await expect(result.locator("[data-here]")).toContainText("Monday");
  await reader.getByRole("button", { name: "Previous change" }).focus();
  await reader.keyboard.press("Enter");
  await expect(reader.getByText("Change 3 of 3")).toBeVisible();
  await expect(result.locator("[data-here]")).toContainText("Bring a pen");
});

test("unchanged blocks can be hidden, and formatting is told from words", async () => {
  await rewrite(writer, "plan", "The same line");
  await textOf(writer).press("Enter");
  await writer.keyboard.type("Another same line");
  await publish(writer, "Plan");
  await writer.goto(`${pageUrl("plan")}/edit`);
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).getByText("Another same line").click({ clickCount: 3 });
  await writer.keyboard.press("ControlOrMeta+b");
  await publish(writer, "Plan");

  await reader.goto(`${pageUrl("plan")}/history/compare?from=4&to=5`);
  const result = comparison(reader);
  await expect(result.getByText("Formatting changed")).toBeVisible();
  await expect(result.locator("ins, del")).toHaveCount(0);
  await expect(result.getByText("The same line", { exact: true })).toBeVisible();
  await reader.getByLabel("Show changes only").check();
  await expect(result.getByText("The same line", { exact: true })).toBeHidden();
  await expect(result.getByText("Another same line")).toBeVisible();
});

test("restoring warns whose edits leave the draft, tells them, and can be taken back", async () => {
  await rewrite(lead, "plan", "Lee is in the middle of this");
  await expect(lead.getByText("All changes saved.")).toBeVisible();

  await writer.goto(`${pageUrl("plan")}/history/1`);
  await writer.getByRole("button", { name: "Restore this version" }).click();
  const asking = writer.getByRole("group", { name: "Confirm restoring" });
  await expect(asking).toContainText("unpublished changes by Lee Lead");
  await asking.getByRole("button", { name: "Cancel" }).click();
  await expect(asking).toBeHidden();

  await writer.getByRole("button", { name: "Restore this version" }).click();
  await asking.getByLabel("What changed (optional)").fill("Monday was right");
  await asking.getByRole("button", { name: "Restore" }).click();
  await expect(article(writer)).toContainText("We meet on Monday");

  await expect(lead.getByText("This draft was replaced.")).toBeVisible();
  await expect(lead.getByRole("button", { name: "Copy my text" })).toBeVisible();
  await reader.goto(`${pageUrl("plan")}/history`);
  await expect(listed(reader, 6)).toContainText("Restored from version 1");
  await expect(listed(reader, 6)).toContainText("Monday was right");
  await expect(listed(reader, 5)).toBeVisible();

  await lead.goto(`${pageUrl("plan")}/drafts`);
  await lead.getByRole("button", { name: "Recover" }).click();
  await expect(lead.getByText("Recovered. It is the draft again.")).toBeVisible();
  await lead.goto(`${pageUrl("plan")}/edit`);
  await expect(textOf(lead)).toContainText("Lee is in the middle of this");
  await reader.goto(pageUrl("plan"));
  await expect(article(reader)).toContainText("We meet on Monday");
});

test("restoring is refused when someone else starts editing meanwhile", async () => {
  await lead.goto(`${pageUrl("plan")}/edit`);
  await publish(lead, "Plan");
  await writer.goto(`${pageUrl("plan")}/history/2`);
  await writer.getByRole("button", { name: "Restore this version" }).click();
  const asking = writer.getByRole("group", { name: "Confirm restoring" });
  await expect(asking).not.toContainText("unpublished changes");
  await rewrite(lead, "plan", "Lee again");
  await expect(lead.getByText("All changes saved.")).toBeVisible();
  await asking.getByRole("button", { name: "Restore" }).click();
  await expect(writer.getByText(/^Not restored\. Someone else changed/)).toBeVisible();
  await writer.getByRole("button", { name: "Restore this version" }).click();
  await expect(asking).toContainText("unpublished changes by Lee Lead");
});

test("a space admin removes a version with its picture, and readers see only that it was removed", async () => {
  await create("Keys", "Nothing yet");
  await rewrite(writer, "keys", "The password is hunter2");
  await writer.keyboard.press("Enter");
  await textOf(writer).evaluate((element, base64) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    data.items.add(new File([bytes], "secret.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }, PNG.toString("base64"));
  await expect(textOf(writer).locator("img")).toBeVisible();
  await publish(writer, "Keys", "Added hunter2");
  await reader.goto(pageUrl("keys"));
  const picture = (await article(reader).locator("img").getAttribute("src"))!;
  expect((await reader.request.get(picture)).status()).toBe(200);
  await rewrite(writer, "keys", "Ask Lee for the password");
  await publish(writer, "Keys");
  expect((await reader.request.get(picture)).status()).toBe(200);

  await lead.goto(`${pageUrl("keys")}/history`);
  await expect(lead.getByLabel("Remove version 3")).toHaveCount(0);
  await lead.getByLabel("Remove version 2").check();
  await lead.getByRole("button", { name: "Remove chosen versions" }).click();
  await expect(lead.getByRole("heading", { name: "Remove versions" })).toBeVisible();
  await expect(lead.getByLabel("secret.png, version 1")).toBeChecked();
  await lead.getByLabel("Reason").selectOption("Password or key");
  await lead.getByLabel(/Note for space admins/).fill("Changed since");
  await lead.getByLabel(/I understand/).check();
  await lead.getByRole("button", { name: "Remove for good" }).click();
  await expect(lead.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(listed(lead, 2)).toContainText("Reason: Password or key. Changed since");

  await reader.goto(`${pageUrl("keys")}/history`);
  await expect(listed(reader, 2)).toContainText("by Lee Lead");
  await expect(listed(reader, 2)).not.toContainText(/hunter2|Password or key|Changed since/);
  await expectNotFound(reader, `${pageUrl("keys")}/history/2`);
  await expectNotFound(reader, `${pageUrl("keys")}/history/99`);
  await expectNotFound(reader, `${pageUrl("keys")}/history/compare?from=1&to=2`);
  expect((await reader.request.get(picture)).status()).toBe(404);
  await reader.goto(pageUrl("keys"));
  await expect(article(reader)).toContainText("Ask Lee for the password");
});

test("only space admins reach removal, and history states its access", async () => {
  for (const page of [writer, reader]) {
    await expectNotFound(page, `${pageUrl("keys")}/history/remove?number=1`);
  }
  for (const path of ["", "/1", "/compare?from=1&to=3"]) {
    await expectNotFound(admin, `${pageUrl("keys")}/history${path}`);
    await expectNotFound(reader, `${pageUrl("missing")}/history${path}`);
  }
  for (const bad of ["/0", "/x", "/1e3", "/compare?from=1", "/compare?from=1&to=1", "?before=x"]) {
    await expectNotFound(reader, `${pageUrl("keys")}/history${bad}`);
  }
});

test("old addresses lead to the history", async () => {
  await create("Former name", "Text");
  await writer.goto(`${pageUrl("former-name")}/edit`);
  await writer.getByLabel("Title").fill("Present name");
  await publish(writer, "Present name");
  await reader.goto(`${pageUrl("former-name")}/history/1`);
  await expect(reader).toHaveURL(new RegExp(`${pageUrl("present-name")}/history/1$`));
  await expect(reader.getByRole("heading", { name: "Former name", level: 1 })).toBeVisible();
  await reader.goto(`${pageUrl("present-name")}/history/compare?from=1&to=2`);
  await expect(comparison(reader)).toContainText("Title:");
});
