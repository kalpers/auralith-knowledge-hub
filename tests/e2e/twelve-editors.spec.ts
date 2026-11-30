import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

/**
 * Twelve people edit one page in real browsers (4.6, Phase 18 D15): each sees the other eleven
 * at the top of the page and on their cursors, they all end with the same text, and publishing
 * warns about the others (4.7).
 */

const PASSWORD = "correct horse battery";
const COUNT = 12;

test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(180_000);

let editors: { page: Page; name: string; initials: string }[] = [];
let url: string;

const textOf = (page: Page) => page.getByRole("textbox", { name: "Page text" });
const editingNow = (page: Page) => page.getByRole("list", { name: "Editing now" }).getByRole("listitem");
/** The page's text without the other editors' cursors drawn into it. */
const documentText = (page: Page) =>
  textOf(page).evaluate((root) => {
    const copy = root.cloneNode(true) as HTMLElement;
    for (const caret of copy.querySelectorAll("[class*='live-caret']")) caret.remove();
    return copy.textContent;
  });
const initialsOf = (name: string) => name.split(" ").map((word) => word[0]).join("");

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const made = JSON.parse(
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/helpers/many-editors.ts", String(COUNT)], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    }),
  ) as { url: string; people: { email: string; name: string }[] };
  url = made.url;
  editors = await Promise.all(
    made.people.map(async ({ email, name }) => {
      const page = await (await browser.newContext()).newPage();
      await page.goto("/sign-in");
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByText(/^Signed in as/)).toBeVisible({ timeout: 30_000 });
      return { page, name, initials: initialsOf(name) };
    }),
  );
});

test("twelve editors see each other, type together and end with the same text", async () => {
  // One at a time, so `next dev` compiles the editor once.
  for (const { page } of editors) {
    await page.goto(`${url}/edit`);
    await expect(textOf(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("All changes saved.")).toBeVisible({ timeout: 30_000 });
  }
  for (const { page } of editors) {
    await expect(editingNow(page)).toHaveCount(COUNT, { timeout: 30_000 });
    for (const other of editors) {
      await expect(page.getByRole("list", { name: "Editing now" }).getByRole("listitem", { name: other.name, exact: true })).toContainText(other.initials);
    }
  }

  // Each adds a line of their own, then all twelve type into their lines at the same time. (People
  // typing at the very same spot would interleave letter by letter, which is correct but unreadable.)
  for (const { page, initials } of editors) {
    await textOf(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type(`Line from ${initials}.`);
    await expect(textOf(editors[0].page)).toContainText(`Line from ${initials}.`);
  }
  await Promise.all(
    editors.map(async ({ page, initials }) => {
      await textOf(page).getByText(`Line from ${initials}.`, { exact: true }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(` Typed by ${initials} with eleven others.`);
    }),
  );
  for (const { page } of editors) {
    for (const other of editors) {
      await expect(textOf(page)).toContainText(`Line from ${other.initials}. Typed by ${other.initials} with eleven others.`, { timeout: 30_000 });
    }
  }
  const texts = await Promise.all(editors.map(({ page }) => documentText(page)));
  expect(new Set(texts).size).toBe(1);

  // Each sees the eleven others' cursors, with their initials and names.
  for (const { page, name } of editors) {
    const carets = page.locator(".live-caret-label");
    await expect(carets).toHaveCount(COUNT - 1, { timeout: 30_000 });
    const labels = await carets.evaluateAll((found) => found.map((label) => [label.textContent, label.getAttribute("data-name")]));
    expect(labels.map(([, shown]) => shown).sort()).toEqual(editors.filter((other) => other.name !== name).map((other) => other.name).sort());
    for (const [initials, shown] of labels) expect(initials).toBe(initialsOf(shown!));
  }
});

test("one publishes while eleven others edit, after a warning", async () => {
  const [first] = editors;
  await expect(first.page.getByText("All changes saved.")).toBeVisible();
  await first.page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(first.page.getByText(/still editing/).first()).toBeVisible();
  await first.page.getByRole("button", { name: "Publish anyway" }).click();
  await expect(first.page.getByRole("heading", { name: "Shared plan", level: 1 })).toBeVisible();
  for (const other of editors.slice(1)) await expect(first.page.getByRole("article")).toContainText(`Line from ${other.initials}.`);
});
