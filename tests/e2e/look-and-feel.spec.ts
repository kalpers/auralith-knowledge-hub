import { execFileSync } from "node:child_process";
import { globSync, mkdirSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";

import { screenshotFolder, testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";
const EMAIL = "lena.look@example.com";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Tests share one database and build on each other.
test.describe.configure({ mode: "serial", retries: 0 });

let person: Page;
let signedOut: Page;
let ids: { spaceId: string; sbuId: string; userId: string; groupId: string; templateId: string };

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

/** Every screen, with the address the test opens. The check below fails if one is missing. */
function screens(): Record<string, string> {
  const space = `/spaces/${ids.spaceId}`;
  const guide = `${space}/pages/release-guide`;
  const notes = `${space}/pages/release-notes`;
  return {
    "/": "/",
    "/account": "/account",
    "/account/notifications": "/account/notifications",
    "/admin/audit": "/admin/audit",
    "/admin/groups": "/admin/groups",
    "/admin/drawing-icons": "/admin/drawing-icons",
    "/admin/settings": "/admin/settings",
    "/admin/spaces": "/admin/spaces",
    "/admin/templates": "/admin/templates",
    "/admin/users": "/admin/users",
    "/admin/users/[userId]": `/admin/users/${ids.userId}`,
    "/favorites": "/favorites",
    "/groups/[groupId]": `/groups/${ids.groupId}`,
    "/invitation": "/invitation",
    "/labels/[name]": "/labels/releases",
    "/notifications": "/notifications",
    "/people/[userId]": `/people/${ids.userId}`,
    "/recent": "/recent",
    "/reset": "/reset",
    "/reset/complete": "/reset/complete",
    "/sbus": "/sbus",
    "/sbus/[sbuId]": `/sbus/${ids.sbuId}`,
    "/sbus/[sbuId]/audit": `/sbus/${ids.sbuId}/audit`,
    "/sbus/[sbuId]/people/[userId]": `/sbus/${ids.sbuId}/people/${ids.userId}`,
    "/sbus/[sbuId]/templates": `/sbus/${ids.sbuId}/templates`,
    "/search": "/search?q=release",
    "/sign-in": "/sign-in",
    "/space-requests": "/space-requests",
    "/spaces": "/spaces",
    "/spaces/[spaceId]": space,
    "/spaces/[spaceId]/copy": `${space}/copy`,
    "/spaces/[spaceId]/import": `${space}/import`,
    "/spaces/[spaceId]/pages/[slug]": guide,
    "/spaces/[spaceId]/pages/[slug]/drafts": `${guide}/drafts`,
    "/spaces/[spaceId]/pages/[slug]/edit": `${guide}/edit`,
    "/spaces/[spaceId]/pages/[slug]/history": `${notes}/history`,
    "/spaces/[spaceId]/pages/[slug]/history/[number]": `${notes}/history/1`,
    "/spaces/[spaceId]/pages/[slug]/history/compare": `${notes}/history/compare?from=1&to=2`,
    "/spaces/[spaceId]/pages/[slug]/history/remove": `${notes}/history/remove?number=1`,
    "/spaces/[spaceId]/pages/[slug]/organize": `${guide}/organize`,
    "/spaces/[spaceId]/pages/[slug]/restrictions": `${guide}/restrictions`,
    "/spaces/[spaceId]/pages/[slug]/share": `${guide}/share`,
    "/spaces/[spaceId]/pages/[slug]/template": `${guide}/template`,
    "/spaces/[spaceId]/pages/[slug]/verify": `${guide}/verify`,
    "/spaces/[spaceId]/requests": `${space}/requests`,
    "/spaces/[spaceId]/settings": `${space}/settings`,
    "/spaces/[spaceId]/templates": `${space}/templates`,
    "/spaces/[spaceId]/trash": `${space}/trash`,
    "/tasks": "/tasks",
    "/templates/[templateId]": `/templates/${ids.templateId}`,
    "/two-step-setup": "/two-step-setup",
  };
}

const PUBLIC = new Set(["/invitation", "/reset", "/reset/complete", "/sign-in"]);

/** Axe finds no WCAG 2.2 A or AA problem (Phase 16, D10, D19). */
async function expectAccessible(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const problems = results.violations.map(
    (violation) =>
      `${label}: ${violation.id} (${violation.help}) at ${violation.nodes
        .slice(0, 3)
        .map((node) => `${node.target.join(" ")} ${node.failureSummary?.replace(/\s+/g, " ") ?? ""}`)
        .join(" | ")}`,
  );
  expect.soft(problems).toEqual([]);
}

/** Anything the Content Security Policy refused, on any screen (Phase 17 D15, D17). */
const policyViolations: string[] = [];
function watchPolicy(page: Page) {
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to (execute|load|apply|connect|frame|create)/i.test(message.text())) {
      policyViolations.push(`${page.url()}: ${message.text()}`);
    }
  });
}

/** Screenshots for the completion report (D21), only when a folder is given. */
async function snap(page: Page, name: string, mode: "light" | "dark") {
  const folder = screenshotFolder();
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: path.join(folder, `${name}-${mode}.png`), fullPage: true });
}

test.beforeAll(async ({ browser }) => {
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", EMAIL, "--name", "Lena Lambert");
  person = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], EMAIL);
  ids = JSON.parse(run("tests/helpers/sample-space.ts", EMAIL).trim());
  signedOut = await (await browser.newContext()).newPage();
  watchPolicy(person);
  watchPolicy(signedOut);
});

test("every screen is in the accessibility check", () => {
  const routes = globSync("src/app/**/page.tsx").map((file) =>
    `/${path.relative("src/app", path.dirname(file)).split(path.sep).join("/")}`.replace(/\/$/, "") || "/",
  );
  expect(Object.keys(screens()).sort()).toEqual(routes.map((route) => (route === "" ? "/" : route)).sort());
});

for (const mode of ["light", "dark"] as const) {
  test(`every screen passes the accessibility check in ${mode} mode`, async () => {
    test.setTimeout(600_000);
    for (const [route, url] of Object.entries(screens())) {
      const page = PUBLIC.has(route) ? signedOut : person;
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
      await page.goto(url);
      await expect(page.locator("h1").first()).toBeVisible();
      if (route.endsWith("/edit")) await expect(page.getByRole("textbox", { name: "Page text" })).toBeVisible();
      await expectAccessible(page, `${route} (${mode})`);
      await snap(page, route.replace(/^\//, "").replace(/[[\]/]+/g, "_") || "home", mode);
    }
    // The editor with live editing, a Mermaid diagram and every other screen ran with no refusal.
    expect(policyViolations).toEqual([]);
  });
}

test("the skip link, menus and tree work from the keyboard", async () => {
  await person.goto(`/spaces/${ids.spaceId}/pages/release-guide`);
  await person.keyboard.press("Tab");
  const skip = person.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await person.keyboard.press("Enter");
  await expect(person.locator("#main")).toBeFocused();

  const more = person.getByRole("button", { name: "More actions" });
  await more.focus();
  await person.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(person.getByRole("link", { name: "History" })).toBeVisible();
  await person.keyboard.press("Tab");
  await expect(person.getByRole("link", { name: "History" })).toBeFocused();
  await person.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();

  const toggle = person.getByRole("button", { name: "Show pages below Release notes" });
  await toggle.focus();
  await person.keyboard.press("Enter");
  await expect(person.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Version 2.3" })).toBeVisible();
  await expect(person.getByRole("button", { name: "Hide pages below Release notes" })).toHaveAttribute("aria-expanded", "true");

  await person.keyboard.press("Control+k");
  const find = person.getByRole("dialog", { name: "Quick find" });
  await expect(find).toBeVisible();
  await person.keyboard.type("Rollback");
  await expect(find.getByRole("option", { name: /Rollback plan/ })).toBeVisible();
  await person.keyboard.press("Escape");
  await expect(find).toBeHidden();
});

test("the chosen appearance is kept on the account, and the sidebar can be hidden", async ({ browser }) => {
  await person.goto("/");
  await expect(person.locator("html")).toHaveAttribute("data-theme", "system");
  await person.getByRole("button", { name: /^Your account/ }).click();
  await person.getByRole("button", { name: "Dark" }).click();
  await expect(person.locator("html")).toHaveAttribute("data-theme", "dark");
  await person.reload();
  await expect(person.locator("html")).toHaveAttribute("data-theme", "dark");
  const background = await person.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).toBe("rgb(21, 24, 23)");

  // Another browser signed in as the same person gets it too.
  const other = await (await browser.newContext()).newPage();
  await other.goto("/sign-in");
  await other.getByLabel("Email").fill(EMAIL);
  await other.getByLabel("Password").fill(PASSWORD);
  await other.getByRole("button", { name: "Sign in" }).click();
  await expect(other.getByText(/^Signed in as/)).toBeVisible();
  await expect(other.locator("html")).toHaveAttribute("data-theme", "dark");
  await other.context().close();

  await person.goto("/account");
  await person.getByRole("group", { name: "Appearance" }).getByRole("button", { name: "Same as device" }).click();
  await expect(person.locator("html")).toHaveAttribute("data-theme", "system");

  await person.goto(`/spaces/${ids.spaceId}`);
  await person.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(person.getByRole("navigation", { name: "Pages" })).toBeHidden();
  await person.reload();
  await expect(person.getByRole("navigation", { name: "Pages" })).toBeHidden();
  await person.getByRole("button", { name: "Show sidebar" }).click();
  await expect(person.getByRole("navigation", { name: "Pages" })).toBeVisible();
});

test("on a phone, a page can be read, commented on and edited, with the sidebar as a drawer (3.11)", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  await context.addCookies(await person.context().cookies());
  const phone = await context.newPage();
  await phone.goto(`/spaces/${ids.spaceId}/pages/release-guide`);
  await expect(phone.getByRole("heading", { name: "Release guide", level: 1 })).toBeVisible();
  await expect(phone.getByRole("navigation", { name: "Pages" })).toBeHidden();
  // Nothing is wider than the screen, apart from content that scrolls in its own box.
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  const opener = phone.getByRole("button", { name: /open space menu/ });
  await opener.click();
  const tree = phone.getByRole("navigation", { name: "Pages" });
  await expect(tree.getByRole("link", { name: "Checklist" })).toBeVisible();
  await phone.keyboard.press("Escape");
  await expect(tree).toBeHidden();
  await expect(opener).toBeFocused();

  await expect(phone.getByRole("button", { name: "Add comment" })).toBeVisible();
  await expect(phone.getByRole("button", { name: "More actions" })).toBeVisible();
  await phone.getByRole("link", { name: "Edit" }).click();
  await expect(phone.getByRole("textbox", { name: "Page text" })).toBeVisible();
  const toolbar = phone.getByRole("toolbar", { name: "Formatting" });
  await expect(toolbar.getByRole("button", { name: "Bold" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Bullet list" })).toBeVisible();
  await expectAccessible(phone, "editor on a phone");
  await snap(phone, "phone-editor", "light");
  await phone.getByRole("button", { name: "Close" }).click();
  await expect(phone.getByRole("heading", { name: "Release guide", level: 1 })).toBeVisible();
  await expectAccessible(phone, "page on a phone");
  await snap(phone, "phone-page", "light");
  await context.close();
});

test("the page screen shows the space sidebar with the way to the page open", async () => {
  await person.goto(`/spaces/${ids.spaceId}/pages/release-guide`);
  const tree = person.getByRole("navigation", { name: "Pages" });
  await expect(tree.getByRole("link", { name: "Release guide" })).toHaveAttribute("aria-current", "page");
  await expect(tree.getByRole("link", { name: "Checklist" })).toBeVisible();
  await expect(tree.getByRole("link", { name: "Version 2.3" })).toBeHidden();
  await tree.getByRole("button", { name: "Show pages below Release notes" }).click();
  await expect(tree.getByRole("link", { name: "Version 2.3" })).toBeVisible();
});
