import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";

import { testWebProcessEnv } from "../../src/config/tooling-env";
import { PNG } from "../helpers/sample-files";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });
// Under `next dev`, each screen these tests open compiles the first time, which can take minutes.
test.setTimeout(240_000);

let ivy: Page; // the Imports SBU's admin
let ian: Page; // its member
let libraryUrl: string;

async function acceptAndSignIn(browser: Browser, link: string, email: string) {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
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

async function createPage(page: Page, title: string, text: string) {
  await page.getByLabel("Page title").fill(title);
  await page.getByRole("button", { name: "Create page" }).click();
  await expect(page.getByRole("heading", { name: "Edit page" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("textbox", { name: "Page text" }).click();
  await page.keyboard.type(text);
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

/** Exports the open page with the choices given, and returns the file's name and bytes. */
async function exportOpenPage(page: Page, options: { tree: boolean; format: "PDF" | "Markdown"; paper?: "A4" | "Letter" }) {
  // The page's Export button opens a dialog (Phase 16).
  const dialog = page.getByRole("dialog", { name: "Export" });
  if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Export options" }).click();
  if (options.tree) await page.getByLabel("This page and the pages below it").check();
  else await page.getByLabel("This page", { exact: true }).check();
  await page.getByRole("combobox", { name: "Format" }).selectOption({ label: options.format });
  if (options.paper) await page.getByRole("combobox", { name: "Paper" }).selectOption({ label: options.paper });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const file = await download;
  return { name: file.suggestedFilename(), bytes: readFileSync((await file.path())!) };
}

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "iris.ie@example.com", "--name", "Iris Admin");
  const admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "iris.ie@example.com");
  await admin.goto("/sbus");
  await admin.getByLabel("Name").fill("Imports");
  await admin.getByRole("button", { name: "Create SBU" }).click();
  await admin.getByRole("link", { name: "Imports", exact: true }).click();
  const invite = async (name: string, email: string) => {
    const form = admin.locator("form", { has: admin.getByRole("button", { name: "Add or invite" }) });
    await form.getByLabel("Name", { exact: true }).fill(name);
    await form.getByLabel("Email").fill(email);
    await form.getByRole("button", { name: "Add or invite" }).click();
    return acceptAndSignIn(browser, await admin.getByLabel("Link", { exact: true }).inputValue(), email);
  };
  ivy = await invite("Ivy Lead", "ivy.ie@example.com");
  await admin.goto("/sbus");
  await admin.getByRole("link", { name: "Imports", exact: true }).click();
  await admin.getByRole("listitem", { name: "Ivy Lead" }).getByRole("button", { name: "Make SBU administrator" }).click();
  await expect(admin.getByText("(ivy.ie@example.com), admin, active")).toBeVisible();
  await admin.goto("/sbus");
  await admin.getByRole("link", { name: "Imports", exact: true }).click();
  ian = await invite("Ian Member", "ian.ie@example.com");

  await ivy.goto("/sbus");
  await ivy.getByRole("link", { name: "Imports", exact: true }).click();
  await ivy.getByLabel("Space name").fill("Library");
  await ivy.getByRole("button", { name: "Create space" }).click();
  await ivy.getByRole("link", { name: "Library", exact: true }).click();
  await expect(ivy.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  libraryUrl = new URL(ivy.url()).pathname;
});

test("a page tree is exported to Markdown and PDF, without pages the person can't view", async () => {
  await ivy.goto(libraryUrl);
  await createPage(ivy, "Guide", "guide text");
  await createPage(ivy, "Steps", "steps text");
  await createPage(ivy, "Private notes", "private text");
  await ivy.goto(`${libraryUrl}/pages/private-notes/restrictions`);
  await ivy.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(ivy.getByText("Restriction saved.")).toBeVisible();

  // Members of the SBU can't export until a space admin lets them (D1a).
  await ian.goto(`${libraryUrl}/pages/guide`);
  await expect(ian.getByRole("heading", { name: "Guide", level: 1 })).toBeVisible();
  await expect(ian.getByRole("button", { name: "Export options" })).toHaveCount(0);

  await ivy.goto(`${libraryUrl}/settings`);
  await ivy.getByLabel("Find a person by name or email").fill("ian.ie@");
  await ivy.getByRole("button", { name: "Find", exact: true }).click();
  const give = ivy.getByRole("listitem", { name: /Give access: Ian Member/ });
  await give.getByLabel("View").check();
  await give.getByLabel("Export").check();
  await give.getByRole("button", { name: /Give access/ }).click();
  await expect(ivy.getByRole("listitem", { name: "Access: Ian Member", exact: true })).toBeVisible();

  await ian.goto(`${libraryUrl}/pages/guide`);
  const markdown = await exportOpenPage(ian, { tree: true, format: "Markdown" });
  expect(markdown.name).toBe("Guide.zip");
  const entries = unzipSync(new Uint8Array(markdown.bytes));
  expect(Object.keys(entries).sort()).toEqual(["Guide.md", "Guide/Steps.md"]);
  expect(Buffer.from(entries["Guide/Steps.md"]).toString("utf8")).toContain("steps text");
  await expect(ian.getByRole("status").filter({ hasText: "Exported." })).toBeVisible();

  const pdf = await exportOpenPage(ian, { tree: true, format: "PDF", paper: "Letter" });
  expect(pdf.name).toBe("Guide.pdf");
  expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-");

  // Ivy may view everything, so their export has the private page.
  await ivy.goto(`${libraryUrl}/pages/guide`);
  const full = await exportOpenPage(ivy, { tree: true, format: "Markdown" });
  expect(Object.keys(unzipSync(new Uint8Array(full.bytes)))).toContain("Guide/Steps/Private notes.md");
});

test("a ZIP is imported as published pages, after a clash is resolved", async () => {
  const zip = zipSync({
    "Guide.md": strToU8("# Guide\n\nAn imported guide. See [the setup](Guide/Setup.md).\n\n![A small picture](images/dot.png)"),
    "Guide/Setup.md": strToU8("# Setup\n\n- [ ] Install\n- [x] Read [the guide](../Guide.md)\n\n<script>alert(1)</script>"),
    "images/dot.png": new Uint8Array(PNG),
    "notes.txt": strToU8("not used"),
  });
  await ivy.goto(libraryUrl);
  await ivy.getByRole("link", { name: "Import Markdown" }).click();
  await expect(ivy.getByRole("heading", { name: "Import Markdown", level: 1 })).toBeVisible();
  await ivy.getByLabel("Markdown files, or one ZIP").setInputFiles({ name: "docs.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await ivy.getByRole("button", { name: "Preview" }).click();

  const preview = ivy.getByRole("region", { name: "Preview" });
  await expect(preview.getByRole("heading", { name: "2 pages, 1 file" })).toBeVisible();
  // "Guide" is used in this space already, so a free title is offered (D15).
  await expect(preview.getByText('"Guide" can\'t be used here, so a new title is suggested.')).toBeVisible();
  await expect(preview.getByLabel("Title for Guide.md")).toHaveValue("Guide 2");
  await preview.getByLabel("Title for Guide.md").fill("Imported guide");
  await expect(preview.getByText("1 file isn't used by any page and won't be imported")).toBeVisible();
  await preview.getByRole("button", { name: "Import" }).click();

  await expect(ivy.getByRole("heading", { name: "Imported guide", level: 1 })).toBeVisible();
  await expect(ivy.getByText("An imported guide.")).toBeVisible();
  await expect(ivy.getByRole("img", { name: "A small picture" })).toBeVisible();
  await ivy.getByRole("link", { name: "the setup" }).click();
  await expect(ivy.getByRole("heading", { name: "Setup", level: 1 })).toBeVisible();
  // HTML is shown as text, never run.
  await expect(ivy.getByText("<script>alert(1)</script>")).toBeVisible();
  await expect(ivy.getByText("Install", { exact: true })).toBeVisible();

  // Readers see the published pages at once.
  await ian.goto(libraryUrl);
  await expect(ian.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Imported guide" })).toBeVisible();
});

test("an import with a file that can't be read is stopped in the preview", async () => {
  await ivy.goto(`${libraryUrl}/import`);
  await ivy.getByLabel("Markdown files, or one ZIP").setInputFiles([
    { name: "good.md", mimeType: "text/markdown", buffer: Buffer.from("# Fine page\n\ntext") },
    { name: "bad.md", mimeType: "text/markdown", buffer: Buffer.from([0xc3, 0x28]) },
  ]);
  await ivy.getByRole("button", { name: "Preview" }).click();
  await expect(ivy.getByText("This file isn't UTF-8 text. Remove it to import the rest.")).toBeVisible();
  await expect(ivy.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
});
