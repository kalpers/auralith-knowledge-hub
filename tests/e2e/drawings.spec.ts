import { execFileSync } from "node:child_process";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

// Drawings in pages (3.12, Phase 21).

const PASSWORD = "correct horse battery";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let writer: Page;
let editor: Page; // a second person editing
let reader: Page;
let spaceUrl: string;

async function signIn(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/^Signed in as/)).toBeVisible();
  return page;
}

const pageUrl = (slug: string) => `${spaceUrl}/pages/${slug}`;
const textOf = (page: Page) => page.getByRole("textbox", { name: "Page text" });
const article = (page: Page) => page.getByLabel("Page content");
const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Drawing editor" });
const nodes = (page: Page) => dialogOf(page).locator(".react-flow__node");
const node = (page: Page, text: string) =>
  dialogOf(page).locator(".react-flow__node").and(page.getByLabel(new RegExp(`: ${text}$`)));
const insert = (page: Page, label: string) =>
  page.getByLabel("Insert", { exact: true }).and(page.locator("select")).selectOption(label);

async function expectAccessible(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(results.violations.map(({ id, nodes: found }) => `${label}: ${id} at ${found[0]?.target.join(" ")}`)).toEqual([]);
}

async function newPage(title: string) {
  await writer.goto(spaceUrl);
  await writer.getByLabel("Page title").fill(title);
  await writer.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(writer)).toBeVisible();
  await textOf(writer).click();
}

async function openEditor(page: Page, slug: string) {
  await page.goto(`${pageUrl(slug)}/edit`);
  await expect(textOf(page)).toBeVisible();
  await expect(page.getByText("All changes saved.")).toBeVisible();
}

async function openDrawing(page: Page) {
  await page.getByRole("button", { name: "Edit drawing" }).first().click();
  await expect(dialogOf(page)).toBeVisible();
  await expect(nodes(page).first()).toBeVisible();
}

async function publish(page: Page, title: string) {
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

/** Drags from one side of a shape to a side of another, as a person connects them. */
async function connect(page: Page, from: Locator, to: Locator) {
  const start = (await from.locator('.canvas-handle[data-handlepos="right"]').boundingBox())!;
  const end = (await to.locator('.canvas-handle[data-handlepos="left"]').boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 });
  await page.mouse.up();
}

test.beforeAll(async ({ browser }) => {
  const output = execFileSync(
    process.execPath,
    [
      "node_modules/tsx/dist/cli.mjs",
      "tests/helpers/e2e-people.ts",
      JSON.stringify({
        sbus: ["Drawing team", "Drawing readers"],
        people: [
          { name: "Dot Drawer", email: "dot21@example.com", sbu: "Drawing team", admin: true },
          { name: "Ike Inker", email: "ike21@example.com", sbu: "Drawing team" },
          { name: "Rae Reader", email: "rae21@example.com", sbu: "Drawing readers" },
        ],
        space: { name: "Drawing room", sbu: "Drawing team", grants: [{ sbu: "Drawing readers", permissions: ["space.view"] }] },
      }),
    ],
    { env: testWebProcessEnv("dev"), encoding: "utf8" },
  );
  spaceUrl = `/spaces/${(JSON.parse(output) as { spaceId: string }).spaceId}`;
  [writer, editor, reader] = await Promise.all(
    ["dot21@example.com", "ike21@example.com", "rae21@example.com"].map((email) => signIn(browser, email)),
  );
});

test("a writer draws a flowchart, and a reader reads it in light and dark", async () => {
  await newPage("Flow");
  await insert(writer, "Flowchart drawing");
  await expect(writer.getByText("4 shapes")).toBeVisible();
  await openDrawing(writer);
  await expect(nodes(writer)).toHaveCount(4);
  await expect(dialogOf(writer).locator(".react-flow__edge")).toHaveCount(4);
  await expectAccessible(writer, "drawing editor");

  // A shape from the list, labeled in the panel and joined to another by dragging.
  await dialogOf(writer).getByRole("button", { name: "Add Database", exact: true }).click();
  await expect(nodes(writer)).toHaveCount(5);
  const panel = dialogOf(writer).getByRole("complementary", { name: "Selected" });
  await panel.getByRole("textbox", { name: "Text", exact: true }).fill("Orders table");
  await expect(node(writer, "Orders table")).toBeVisible();
  await connect(writer, node(writer, "Do the work"), node(writer, "Orders table"));
  await expect(dialogOf(writer).locator(".react-flow__edge")).toHaveCount(5);

  // Typing in place.
  await node(writer, "Start").dblclick();
  await writer.getByLabel("Shape text").fill("Begin");
  await writer.keyboard.press("Enter");
  await expect(node(writer, "Begin")).toBeVisible();

  // Undo takes back the last change, and Escape closes.
  await dialogOf(writer).getByRole("button", { name: "Undo" }).click();
  await expect(node(writer, "Start")).toBeVisible();
  await dialogOf(writer).getByRole("button", { name: "Redo" }).click();
  await expect(node(writer, "Begin")).toBeVisible();
  await dialogOf(writer).getByRole("button", { name: "Show all" }).click();
  // Escape with nothing being typed closes.
  await writer.keyboard.press("Escape");
  await expect(dialogOf(writer)).toHaveCount(0);
  await expect(writer.getByText("5 shapes")).toBeVisible();
  await publish(writer, "Flow");

  await reader.goto(pageUrl("flow"));
  const figure = article(reader).getByRole("img", { name: "Drawing" });
  await expect(figure).toBeVisible();
  await expect(figure).toContainText("Orders table");
  await expect(figure).toContainText("Begin");
  await article(reader).getByText("Shapes and connections").click();
  await expect(article(reader).getByText("Do the work to Orders table", { exact: true })).toBeVisible();
  // Readers are not sent React Flow.
  await expect(reader.locator(".react-flow")).toHaveCount(0);
  for (const mode of ["light", "dark"] as const) {
    await reader.emulateMedia({ colorScheme: mode });
    await reader.reload();
    await expect(figure).toBeVisible();
    await expectAccessible(reader, `reading a drawing (${mode})`);
  }
  await reader.emulateMedia({ colorScheme: "light" });
});

test("a mind map grows from the keyboard", async () => {
  await newPage("Ideas");
  await insert(writer, "Mind map");
  await openDrawing(writer);
  await node(writer, "Main idea").click();
  await writer.keyboard.press("Tab");
  await writer.getByLabel("Shape text").fill("Child idea");
  await writer.keyboard.press("Enter");
  await expect(node(writer, "Child idea")).toBeVisible();
  await writer.keyboard.press("Enter");
  await writer.getByLabel("Shape text").fill("Sibling idea");
  await writer.keyboard.press("Enter");
  await expect(nodes(writer)).toHaveCount(5);
  // Each topic hangs from the main idea, laid out for the writer.
  await expect(dialogOf(writer).locator(".react-flow__edge")).toHaveCount(4);
  await writer.keyboard.press("Escape");
  await publish(writer, "Ideas");
  await reader.goto(pageUrl("ideas"));
  await expect(article(reader).getByRole("img", { name: "Drawing" })).toContainText("Sibling idea");
});

test("two people edit one drawing and see each other's selection", async () => {
  await openEditor(writer, "flow");
  await openEditor(editor, "flow");
  await openDrawing(writer);
  await openDrawing(editor);
  await node(writer, "Orders table").click();
  await expect(node(editor, "Orders table").locator(".canvas-others")).toHaveText("DD");
  await dialogOf(editor).getByRole("button", { name: "Add Queue icon" }).click();
  await expect(nodes(writer)).toHaveCount(6);
  await dialogOf(editor).getByRole("complementary", { name: "Selected" }).getByRole("textbox", { name: "Text", exact: true }).fill("Jobs");
  await expect(node(writer, "Jobs")).toBeVisible();
  await writer.keyboard.press("Escape");
  await editor.keyboard.press("Escape");
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  await writer.getByRole("button", { name: "Publish", exact: true }).click();
  // The other editor is named first (4.4).
  await expect(writer.getByRole("alert").filter({ hasText: "Ike Inker is still editing." })).toBeVisible();
  await writer.getByRole("button", { name: "Publish anyway" }).click();
  await expect(writer.getByRole("heading", { name: "Flow", level: 1 })).toBeVisible();
  await reader.goto(pageUrl("flow"));
  await expect(article(reader).getByRole("img", { name: "Drawing" })).toContainText("Jobs");
});

test("React Flow is loaded only when a drawing is opened", async ({ browser }) => {
  // A context of its own, so nothing is already in the browser's cache.
  const context = await browser.newContext({ storageState: await writer.context().storageState() });
  const page = await context.newPage();
  let bytes = 0;
  page.on("response", async (response) => {
    if (response.request().resourceType() !== "script") return;
    bytes += (await response.body().catch(() => Buffer.alloc(0))).length;
  });
  await openEditor(page, "flow");
  await page.waitForLoadState("networkidle");
  const before = bytes;
  await openDrawing(page);
  await page.waitForLoadState("networkidle");
  console.log(`Scripts: ${before} bytes for the editor, ${bytes - before} more on opening a drawing`);
  expect(bytes - before).toBeGreaterThan(30_000);
  await context.close();
});

test("phones read drawings, and don't offer to edit them", async ({ browser }) => {
  const context = await browser.newContext({
    storageState: await writer.context().storageState(),
    viewport: { width: 390, height: 800 },
  });
  const page = await context.newPage();
  await openEditor(page, "flow");
  await expect(page.getByText("6 shapes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit drawing" })).toBeHidden();
  await page.goto(pageUrl("flow"));
  await expect(article(page).getByRole("img", { name: "Drawing" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await context.close();
});
