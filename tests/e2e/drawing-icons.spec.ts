import { execFileSync } from "node:child_process";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { zipSync } from "fflate";

import { testWebProcessEnv } from "../../src/config/tooling-env";

// Cloud service libraries and uploaded icon packs in drawings (3.12, Phase 22).

const PASSWORD = "correct horse battery";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let writer: Page;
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
const libraries = (page: Page) => dialogOf(page).getByRole("region", { name: "Libraries" });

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

const svg = (body: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${body}</svg>`);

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

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], { env: testWebProcessEnv("dev"), encoding: "utf8" });
  // Other files made their own first administrator in the shared database.
  run("tests/helpers/reset-accounts.ts");
  const output = run(
    "tests/helpers/e2e-people.ts",
    JSON.stringify({
      sbus: ["Icon team", "Icon readers"],
      people: [
        // The SBU's admin, so the space's too, but no organization admin.
        { name: "Wes Writer", email: "wes22@example.com", sbu: "Icon team", admin: true },
        { name: "Rio Reader", email: "rio22@example.com", sbu: "Icon readers" },
      ],
      space: { name: "Cloud room", sbu: "Icon team", grants: [{ sbu: "Icon readers", permissions: ["space.view"] }] },
    }),
  );
  spaceUrl = `/spaces/${(JSON.parse(output) as { spaceId: string }).spaceId}`;
  // An organization admin, with no access to the space.
  const invited = run("src/cli/create-admin.ts", "--email", "ada22@example.com", "--name", "Ada Iconadmin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(invited)![0], "ada22@example.com");
  [writer, reader] = await Promise.all(["wes22@example.com", "rio22@example.com"].map((email) => signIn(browser, email)));
});

test("an admin uploads an icon pack, and others can't open the screen", async () => {
  await admin.goto("/");
  await admin.getByRole("button", { name: /^Your account/ }).click();
  await admin.getByRole("link", { name: "Drawing icons" }).click();
  await expect(admin.getByRole("heading", { name: "Drawing icons", level: 1 })).toBeVisible();
  await expectAccessible(admin, "drawing icons screen");

  const zip = zipSync({
    "Data/Ingest_Robot.svg": svg('<rect width="48" height="48" rx="8" fill="#0b7a75"/><circle cx="24" cy="24" r="10" fill="#fff"/>'),
    "Data/Queue_Box.svg": svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#335"/><stop offset="1" stop-color="#88a"/></linearGradient></defs><rect width="48" height="48" fill="url(#g)"/>'),
    "Data/Sneaky.svg": svg('<script>alert(1)</script><image href="https://example.com/x.png"/>'),
    "notes.txt": new TextEncoder().encode("not an icon"),
  });
  await admin.getByLabel("Name", { exact: true }).fill("Team icons");
  await admin.getByLabel("Source and licence").fill("Drawn by the team, free to use.");
  await admin.getByLabel("One ZIP of SVG files, or SVG files").setInputFiles({ name: "team.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await admin.getByRole("button", { name: "Upload pack" }).click();
  await expect(admin.getByText("Uploaded 2 icons.")).toBeVisible();
  await admin.getByText("1 file was left out").click();
  await expect(admin.getByText("Data/Sneaky.svg draws nothing that can be kept")).toBeVisible();
  const pack = admin.getByRole("listitem", { name: "Team icons" });
  await expect(pack).toContainText("2 icons");
  await expect(pack).toContainText("Source and licence: Drawn by the team, free to use.");
  await expectAccessible(admin, "drawing icons screen with a pack");

  // A writer has no such link, and the address looks like a missing page.
  await writer.goto("/");
  await writer.getByRole("button", { name: /^Your account/ }).click();
  await expect(writer.getByRole("link", { name: "Organization templates" })).toHaveCount(0);
  await expect(writer.getByRole("link", { name: "Drawing icons" })).toHaveCount(0);
  const response = await writer.goto("/admin/drawing-icons");
  expect(response?.status()).toBe(404);
});

test("a writer places a Snowflake service and an uploaded icon, and a reader sees both in light and dark", async () => {
  await newPage("Pipeline");
  await insert(writer, "Architecture drawing");
  await openDrawing(writer);
  await expect(nodes(writer)).toHaveCount(5);

  // Every item in the palette shows its name, and a library's items show their vendor's color.
  await expect(dialogOf(writer).getByRole("button", { name: "Add Database icon" })).toContainText("Database");
  await libraries(writer).getByText("Snowflake", { exact: true }).click();
  const inLibrary = libraries(writer).getByRole("button", { name: "Add Snowpipe (Snowflake)" });
  await expect(inLibrary).toHaveText("Snowpipe");
  expect(await inLibrary.locator(".canvas-icon").evaluate((icon) => getComputedStyle(icon).stroke)).toBe("rgb(41, 181, 232)");
  await libraries(writer).getByText("Snowflake", { exact: true }).click();

  // Found items name their library too.
  const search = libraries(writer).getByRole("searchbox", { name: "Find a service or icon" });
  await search.fill("snowpipe");
  await expect(libraries(writer).getByRole("button", { name: "Add Snowpipe (Snowflake)" })).toHaveText("Snowpipe (Snowflake)");
  await libraries(writer).getByRole("button", { name: "Add Snowpipe (Snowflake)" }).click();
  await expect(node(writer, "Snowpipe")).toBeVisible();
  await expect(node(writer, "Snowpipe")).toHaveAccessibleName("Snowpipe (Snowflake): Snowpipe");

  await search.fill("ingest");
  await libraries(writer).getByRole("button", { name: "Add Data / Ingest Robot (Team icons)" }).click();
  await expect(node(writer, "Ingest Robot")).toHaveAccessibleName("Icon, Ingest Robot: Ingest Robot");
  await expect(nodes(writer)).toHaveCount(7);
  // Joined from the panel; the starter has three lines.
  const panel = dialogOf(writer).getByRole("complementary", { name: "Selected" });
  const edges = dialogOf(writer).locator(".react-flow__edge");
  await expect(edges).toHaveCount(3);
  await node(writer, "Snowpipe").click();
  await panel.getByLabel("Connect to").selectOption({ label: "Ingest Robot" });
  await expect(edges).toHaveCount(4);
  await expect(edges.and(writer.getByLabel("Line from Snowpipe to Ingest Robot"))).toHaveCount(1);

  // A service can be swapped for a generic icon from the panel.
  await node(writer, "Snowpipe").click();
  await expect(panel.getByRole("button", { name: "Use a generic icon instead" })).toBeVisible();
  await search.fill("");
  await libraries(writer).getByText("Team icons (2)").click();
  await expect(libraries(writer).getByRole("button", { name: "Add Data / Queue Box (Team icons)" })).toBeVisible();
  await expectAccessible(writer, "drawing editor with libraries");
  await writer.keyboard.press("Escape");
  await expect(dialogOf(writer)).toHaveCount(0);
  await publish(writer, "Pipeline");

  await reader.goto(pageUrl("pipeline"));
  const figure = article(reader).getByRole("img", { name: "Drawing" });
  await expect(figure).toContainText("Snowpipe");
  await expect(figure).toContainText("Snowflake");
  await expect(figure).toContainText("Ingest Robot");
  await expect(figure.locator(".canvas-icon-missing")).toHaveCount(0);
  // The service is drawn in its vendor's color.
  const service = figure.locator('.canvas-shape[data-vendor="snowflake"]');
  expect(await service.locator(".canvas-icon").evaluate((icon) => getComputedStyle(icon).stroke)).toBe("rgb(41, 181, 232)");
  await article(reader).getByText("Shapes and connections").click();
  await expect(article(reader).getByText("Snowpipe (Snowflake)", { exact: false }).first()).toBeVisible();
  for (const mode of ["light", "dark"] as const) {
    await reader.emulateMedia({ colorScheme: mode });
    await reader.reload();
    await expect(figure).toBeVisible();
    await expectAccessible(reader, `reading cloud services (${mode})`);
  }
  await reader.emulateMedia({ colorScheme: "light" });
});

test("a starting set adds a vendor's services below the drawing", async () => {
  await newPage("Warehouse");
  await insert(writer, "Architecture drawing");
  await openDrawing(writer);
  await dialogOf(writer).getByLabel("Add a starting set").selectOption("snowflake");
  // A group and four services, joined in a row.
  await expect(nodes(writer)).toHaveCount(10);
  await expect(node(writer, "Snowpipe")).toBeVisible();
  await expect(dialogOf(writer).locator(".react-flow__edge")).toHaveCount(6);
  await writer.keyboard.press("Escape");
  await publish(writer, "Warehouse");
});

test("a retired pack leaves the palette but not drawings, and a deleted one leaves placeholders", async () => {
  await admin.goto("/admin/drawing-icons");
  const pack = admin.getByRole("listitem", { name: "Team icons" });
  await pack.getByRole("button", { name: "Retire" }).click();
  await expect(pack).toContainText("(retired: hidden from the palette)");

  await reader.goto(pageUrl("pipeline"));
  const figure = article(reader).getByRole("img", { name: "Drawing" });
  await expect(figure).toContainText("Ingest Robot");
  await expect(figure.locator(".canvas-icon-missing")).toHaveCount(0);

  await writer.goto(`${pageUrl("pipeline")}/edit`);
  await openDrawing(writer);
  await expect(node(writer, "Ingest Robot")).toHaveAccessibleName("Icon, Ingest Robot: Ingest Robot");
  await expect(libraries(writer).getByText("Team icons (2)")).toHaveCount(0);
  await writer.keyboard.press("Escape");

  await pack.getByText("Delete for good").click();
  await pack.getByRole("button", { name: "Delete Team icons" }).click();
  await expect(admin.getByRole("listitem", { name: "Team icons" })).toHaveCount(0);
  await reader.reload();
  await expect(figure.locator(".canvas-icon-missing")).toHaveCount(1);
  await expect(figure).toContainText("Ingest Robot");
});
