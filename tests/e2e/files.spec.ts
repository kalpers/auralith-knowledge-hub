import { execFileSync } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";
import { HTML, makePdf, MP4, SVG } from "../helpers/sample-files";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let lead: Page; // SBU and space admin
let writer: Page;
let reader: Page;
let spaceUrl: string;

/** A real image of this size. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x40);
  for (let row = 0; row < height; row += 1) rows[row * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const IMAGE = png(200, 100);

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
const listed = (page: Page, name: string) => page.getByRole("listitem", { name, exact: true });
const insert = (page: Page, label: string) =>
  page.getByLabel("Insert", { exact: true }).and(page.locator("select")).selectOption(label);

async function newEditorPage(title: string, page = writer) {
  await page.goto(spaceUrl);
  await page.getByLabel("Page title").fill(title);
  await page.getByRole("button", { name: "Create page" }).click();
  await expect(textOf(page)).toBeVisible();
  await textOf(page).click();
}

async function save(page: Page, title: string) {
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

async function openEditor(page: Page, slug: string) {
  await page.goto(`${pageUrl(slug)}/edit`);
  await expect(textOf(page)).toBeVisible();
}

/** Pastes or drops files, as from another program. */
async function give(page: Page, how: "paste" | "drop", files: { name: string; type: string; bytes: Buffer }[], html = "") {
  await textOf(page).evaluate(
    (element, input) => {
      const data = new DataTransfer();
      for (const { name, type, base64 } of input.files) {
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        data.items.add(new File([bytes], name, { type }));
      }
      if (input.html) data.setData("text/html", input.html);
      const options = { bubbles: true, cancelable: true };
      const box = element.getBoundingClientRect();
      element.dispatchEvent(
        input.how === "paste"
          ? new ClipboardEvent("paste", { ...options, clipboardData: data })
          : new DragEvent("drop", { ...options, dataTransfer: data, clientX: box.left + 20, clientY: box.top + 20 }),
      );
    },
    { how, html, files: files.map(({ name, type, bytes }) => ({ name, type, base64: bytes.toString("base64") })) },
  );
}

async function choose(page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent("filechooser");
  await insert(page, "Image, video or file");
  await (await chooser).setFiles(files);
}

async function addToList(page: Page, name: string, buffer: Buffer, mimeType = "application/octet-stream") {
  await page.getByLabel("Add files").setInputFiles({ name, mimeType, buffer });
  await expect(page.getByText("1 file added.")).toBeVisible();
}

/** Whether the image really arrived and was drawn. */
const drawn = (page: Page, index = 0) =>
  article(page)
    .locator("img")
    .nth(index)
    .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth);

test.beforeAll(async ({ browser }) => {
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "fay@example.com", "--name", "Fay Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "fay@example.com");
  for (const name of ["Drawers", "Viewers"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Drawers", "Lou Lead", "lou@example.com");
  writer = await invite(browser, "Drawers", "Wes Writer", "wes@example.com");
  reader = await invite(browser, "Viewers", "Rio Reader", "rio@example.com");
  await openSbu(admin, "Drawers");
  await admin
    .getByRole("listitem", { name: "Lou Lead" })
    .getByRole("button", { name: "Make SBU administrator" })
    .click();
  await expect(admin.getByText("(lou@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Drawers");
  await lead.getByLabel("Space name").fill("Pictures");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Pictures" }).click();
  await expect(lead.getByRole("heading", { name: "Pictures" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  await lead.getByRole("button", { name: "Give access to Viewers" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Viewers", exact: true })).toBeVisible();
});

test("images are pasted, dropped and chosen, described, sized and published", async () => {
  await newEditorPage("Gallery");
  await writer.keyboard.type("Before");
  await give(writer, "paste", [{ name: "image.png", type: "image/png", bytes: IMAGE }]);
  await expect(textOf(writer).locator("[data-media] img")).toHaveCount(1);
  await give(writer, "paste", [{ name: "image.png", type: "image/png", bytes: IMAGE }]);
  await expect(textOf(writer).locator("[data-media] img")).toHaveCount(2);
  await give(writer, "drop", [{ name: "dropped.png", type: "image/png", bytes: IMAGE }]);
  await expect(textOf(writer).locator("[data-media] img")).toHaveCount(3);
  await textOf(writer).locator(":scope > p").last().click();
  await choose(writer, { name: "clip.mp4", mimeType: "video/mp4", buffer: MP4 }, { name: "data.zip", mimeType: "application/zip", buffer: Buffer.from([0x50, 0x4b, 3, 4, 0]) });
  await expect(textOf(writer).locator("[data-media] video")).toHaveCount(1);
  await expect(textOf(writer).getByText("data.zip (5 B)")).toBeVisible();

  await textOf(writer).locator("[data-media] img").first().click();
  const bar = writer.getByRole("group", { name: "File", exact: true });
  await bar.getByLabel("Alt text, for people who can't see it").fill("Four gray squares");
  await bar.getByLabel("Caption").fill("Our squares");
  await bar.getByLabel("Width").selectOption("50");
  await bar.getByLabel("Position").selectOption("right");
  // A person sees nothing of the draft, not even by address.
  const address = await textOf(writer).locator("[data-media] img").first().getAttribute("src");
  expect((await reader.request.get(address!)).status()).toBe(404);
  expect((await writer.request.get(address!)).status()).toBe(200);

  await save(writer, "Gallery");
  await reader.goto(pageUrl("gallery"));
  const image = article(reader).getByRole("img", { name: "Four gray squares" });
  await expect(image).toBeVisible();
  await expect.poll(() => drawn(reader)).toBe(200);
  await expect(article(reader).locator("figure").first()).toHaveAttribute("style", "width:50%");
  await expect(article(reader).locator("figure[data-align=right] figcaption")).toHaveText("Our squares");
  await expect(article(reader).locator("video")).toHaveCount(1);
  expect((await reader.request.get(address!)).status()).toBe(200);
});

test("an image is resized by dragging", async () => {
  await openEditor(writer, "gallery");
  const figure = textOf(writer).locator("[data-media]").nth(1);
  const handle = figure.locator(".media-resize");
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  const before = (await figure.boundingBox())!.width;
  await writer.mouse.move(box.x + 5, box.y + 5);
  await writer.mouse.down();
  await writer.mouse.move(box.x + 60, box.y + 5, { steps: 5 });
  await writer.mouse.up();
  await expect(figure).toHaveAttribute("style", /width: \d+%/);
  expect((await figure.boundingBox())!.width).toBeGreaterThan(before + 50);
  await writer.getByRole("button", { name: "Close" }).click();
});

test("what a program sends as text and a picture of it is pasted as text", async () => {
  await newEditorPage("Pasted pictures");
  await writer.keyboard.type("Words");
  const picture = { name: "image.png", type: "image/png", bytes: IMAGE };
  await give(writer, "paste", [picture], "<table><tr><td>cell words</td></tr></table>");
  await expect(textOf(writer).getByText("cell words")).toBeVisible();
  await expect(textOf(writer).locator("[data-media]")).toHaveCount(0);
  await textOf(writer).locator(":scope > p").first().click();
  // One image copied from a site arrives as a file, and only its address is HTML.
  const requests: string[] = [];
  writer.on("request", (request) => requests.push(request.url()));
  await give(writer, "paste", [picture], '<img src="https://elsewhere.example/x.png">');
  await expect(textOf(writer).locator("[data-media] img")).toHaveCount(1);
  await expect(writer.getByText("left out")).toHaveCount(0);
  await textOf(writer).locator(":scope > p").first().click();
  await give(
    writer,
    "paste",
    [],
    `<p>inside words</p><img src="data:image/png;base64,${IMAGE.toString("base64")}"><img src="https://elsewhere.example/y.png">`,
  );
  await expect(textOf(writer).locator("[data-media] img")).toHaveCount(2);
  await expect(writer.getByText("1 image was left out.")).toBeVisible();
  expect(requests.filter((url) => url.includes("elsewhere"))).toEqual([]);
});

test("others keep typing while a file is sent, and it appears for everyone when done", async () => {
  await newEditorPage("Together");
  await writer.keyboard.type("First line");
  await openEditor(lead, "together");
  await expect(textOf(lead)).toContainText("First line");
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  await writer.route("**/api/pages/*/files?*", async (route) => {
    await held;
    await route.continue();
  });
  await textOf(writer).click();
  await writer.keyboard.press("Control+End");
  await give(writer, "paste", [{ name: "late.png", type: "image/png", bytes: IMAGE }]);
  await expect(writer.getByRole("list", { name: "Uploads" })).toContainText("Sending late.png");
  await expect(lead.getByRole("list", { name: "Uploads" })).toHaveCount(0);
  await textOf(lead).click();
  await lead.keyboard.press("Control+End");
  await lead.keyboard.press("Enter");
  await lead.keyboard.type("Typed meanwhile");
  await textOf(lead).locator(":scope > p").first().click({ position: { x: 1, y: 8 } });
  // The browser tells the editor about the selection a moment later.
  await lead.waitForTimeout(200);
  await lead.keyboard.type("Top ");
  await expect(textOf(writer)).toContainText("Typed meanwhile");
  await expect(textOf(lead).locator("[data-media]")).toHaveCount(0);
  go();
  for (const page of [writer, lead]) {
    await expect(textOf(page).locator("[data-media] img")).toHaveCount(1);
    // Where it was dropped in, not where others typed.
    await expect(textOf(page).locator(":scope > *").nth(0)).toContainText("Top First line");
    await expect(textOf(page).locator(":scope > *").nth(1)).toHaveAttribute("data-media", "");
    await expect(textOf(page).locator(":scope > *").nth(2)).toContainText("Typed meanwhile");
  }
  await writer.unroute("**/api/pages/*/files?*");
  await writer.getByRole("button", { name: "Publish" }).click();
  await writer.getByRole("button", { name: "Publish anyway" }).click();
  await expect(writer.getByRole("heading", { name: "Together", level: 1 })).toBeVisible();
});

test("a file is replaced, and published pages keep their version until published again", async () => {
  await newEditorPage("Report");
  await choose(writer, { name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("version one") });
  await expect(textOf(writer).getByText("report.txt (11 B)")).toBeVisible();
  await save(writer, "Report");
  await addToList(writer, "REPORT.TXT", Buffer.from("version number two"));
  await reader.goto(pageUrl("report"));
  await expect(article(reader).getByText("11 B")).toBeVisible();
  await expect(listed(reader, "report.txt").getByText("18 B")).toBeVisible();
  await reader.getByText("Older versions").click();
  await expect(listed(reader, "report.txt").getByRole("link", { name: "Version 1" })).toBeVisible();

  await openEditor(writer, "report");
  await textOf(writer).getByText("report.txt").click();
  await writer.getByRole("button", { name: "Use newest version" }).click();
  await expect(textOf(writer).getByText("report.txt (18 B)")).toBeVisible();
  await save(writer, "Report");
  await reader.goto(pageUrl("report"));
  await expect(article(reader).getByText("18 B")).toBeVisible();
});

test("PDFs and text are previewed, and files download under their own name", async () => {
  const errors: string[] = [];
  reader.on("dialog", (dialog) => {
    errors.push(dialog.message());
    void dialog.dismiss();
  });
  reader.on("pageerror", (error) => errors.push(error.message));
  await newEditorPage("Previews");
  await writer.keyboard.type("x");
  await save(writer, "Previews");
  await addToList(writer, "pages.pdf", makePdf("First page", "Second page"));
  await addToList(writer, "page.html", HTML);
  await addToList(writer, "Résumé 1.docx", Buffer.from([0x50, 0x4b, 3, 4, 0]));
  await addToList(writer, "broken.pdf", Buffer.from("%PDF-1.7 nothing else"));

  await reader.goto(pageUrl("previews"));
  await reader.getByRole("button", { name: "Preview pages.pdf, version 1" }).click();
  const dialog = reader.getByRole("dialog");
  await expect(dialog.getByText("Page 1 of 2")).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator("canvas")).toHaveAttribute("data-page", "1");
  const inked = () =>
    dialog.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      for (let index = 0; index < data.length; index += 4) if (data[index] < 100 && data[index + 3] > 0) dark += 1;
      return dark;
    });
  expect(await inked()).toBeGreaterThan(50);
  await dialog.getByRole("button", { name: "Next page" }).click();
  await expect(dialog.locator("canvas")).toHaveAttribute("data-page", "2");
  await dialog.getByRole("button", { name: "Close" }).click();

  await reader.getByRole("button", { name: "Preview page.html, version 1" }).click();
  await expect(dialog.locator("pre")).toHaveText("<!doctype html><script>alert(1)</script>");
  await dialog.getByRole("button", { name: "Close" }).click();
  await reader.getByRole("button", { name: "Preview broken.pdf, version 1" }).click();
  await expect(dialog.getByText("This PDF can't be shown.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(reader.getByRole("button", { name: /Preview Résumé/ })).toHaveCount(0);

  const download = reader.waitForEvent("download");
  await reader.getByRole("link", { name: "Résumé 1.docx" }).click();
  expect((await download).suggestedFilename()).toBe("Résumé 1.docx");
  expect(errors).toEqual([]);
});

test("hostile files run nothing, whatever they are called", async () => {
  const dialogs: string[] = [];
  const page = await reader.context().newPage();
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  const hostile: [string, Buffer][] = [
    ["evil.svg", SVG],
    ["evil.png", HTML],
    ["evil.pdf", makePdf("x")],
    ["evil.gif", Buffer.concat([Buffer.from("GIF89a/*"), HTML, Buffer.from("*/=1;alert(1)")])],
    ["evil.xhtml", Buffer.from('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>')],
  ];
  await writer.goto(pageUrl("previews"));
  for (const [name, bytes] of hostile) await addToList(writer, name, bytes);
  await reader.goto(pageUrl("previews"));
  for (const [name] of hostile) {
    const href = await listed(reader, name).getByRole("link", { name }).getAttribute("href");
    const address = href!.replace("?download", "");
    const response = await reader.request.get(address);
    const headers = response.headers();
    expect(headers["content-type"], name).toMatch(/^(application\/octet-stream|image\/gif)$/);
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"]).toContain("sandbox");
    expect(headers["cache-control"]).toBe("private, no-cache");
    expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
    // Opening it downloads it, or shows a broken image.
    await page.goto(address).catch(() => {});
    await page.goto(spaceUrl);
    // Used as a script or a frame, it does nothing either.
    await page.evaluate((src) => {
      for (const tag of ["script", "iframe"] as const) {
        const made = window.document.createElement(tag);
        made.src = src;
        window.document.body.append(made);
      }
    }, address);
    await page.waitForTimeout(300);
  }
  expect(dialogs).toEqual([]);
  await page.close();
  // Another site can't make someone upload.
  const id = await writer.request.post("/api/pages/7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1/files?name=a&place=list", {
    headers: { origin: "https://evil.example" },
    data: "x",
  });
  expect(id.status()).toBe(403);
});

test("files are renamed, trashed, restored and deleted for good", async () => {
  await writer.goto(pageUrl("report"));
  await expect(writer.getByRole("button", { name: "Delete file" })).toHaveCount(0);
  await writer.getByText("Rename or delete").click();
  await writer.getByLabel("File name").fill("final.txt");
  await writer.getByRole("button", { name: "Rename file" }).click();
  await expect(listed(writer, "final.txt")).toBeVisible();

  await lead.goto(pageUrl("report"));
  await lead.getByText("Rename or delete").click();
  await lead.getByRole("button", { name: "Delete file" }).click();
  await expect(listed(lead, "final.txt")).toHaveCount(0);
  await reader.goto(pageUrl("report"));
  await expect(article(reader).getByText("This file is not available.")).toBeVisible();
  await addToList(lead, "final.txt", Buffer.from("another"));

  await lead.goto(`${spaceUrl}/trash`);
  await listed(lead, "final.txt").getByRole("button", { name: "Restore file" }).click();
  await expect(lead.getByText("Its name is in use on the page now.")).toBeVisible();
  await listed(lead, "final.txt").getByLabel("New name, if needed").fill("restored.txt");
  await listed(lead, "final.txt").getByRole("button", { name: "Restore file" }).click();
  await expect(listed(lead, "final.txt")).toHaveCount(0);
  await reader.goto(pageUrl("report"));
  await expect(article(reader).getByText("restored.txt")).toBeVisible();

  await lead.goto(pageUrl("report"));
  await listed(lead, "restored.txt").getByText("Rename or delete").click();
  await listed(lead, "restored.txt").getByRole("button", { name: "Delete file" }).click();
  await expect(listed(lead, "restored.txt")).toHaveCount(0);
  await lead.goto(`${spaceUrl}/trash`);
  await listed(lead, "restored.txt").getByRole("button", { name: "Delete file for good" }).click();
  await expect(listed(lead, "restored.txt")).toHaveCount(0);
  await reader.goto(pageUrl("report"));
  await expect(article(reader).getByText("This file was deleted.")).toBeVisible();
});

test("a file pasted from another page gets its own copy there", async () => {
  await openEditor(writer, "together");
  await textOf(writer).click();
  await writer.keyboard.press("Control+a");
  await writer.keyboard.press("Control+c");
  const before = await textOf(writer).locator("[data-media] img").getAttribute("src");
  await newEditorPage("Pasted file");
  await writer.keyboard.press("Control+v");
  const image = textOf(writer).locator("[data-media] img");
  await expect(image).toHaveCount(1);
  expect(await image.getAttribute("src")).not.toBe(before);
  await save(writer, "Pasted file");
  await reader.goto(pageUrl("pasted-file"));
  await expect.poll(() => drawn(reader)).toBe(200);
  await expect(listed(reader, "late.png")).toBeVisible();
});

test("the size limit is set by organization admins, and too large files are refused", async () => {
  await admin.goto("/admin/settings");
  await expect(admin.getByText("uploads aren't scanned for viruses")).toBeVisible();
  await admin.getByLabel("Largest file, in MB").fill("1");
  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("Saved.")).toBeVisible();
  await writer.goto(pageUrl("report"));
  await writer.getByLabel("Add files").setInputFiles({ name: "big.bin", mimeType: "", buffer: Buffer.alloc(1024 * 1024 + 1) });
  await expect(writer.getByText("big.bin: It is larger than 1 MB.")).toBeVisible();
  // Checked on the server too.
  const upload = writer.waitForRequest("**/api/pages/*/files?*");
  await addToList(writer, "small.txt", Buffer.from("ok"));
  const refused = await writer.request.post((await upload).url(), {
    headers: { origin: new URL(writer.url()).origin },
    data: Buffer.alloc(1024 * 1024 + 1),
  });
  expect(refused.status()).toBe(413);
  await admin.getByLabel("Largest file, in MB").fill("100");
  await admin.getByRole("button", { name: "Save", exact: true }).click();
  await expect(admin.getByText("Saved.")).toBeVisible();
});

test("someone who loses access can't download any more", async () => {
  await reader.goto(pageUrl("together"));
  const address = (await article(reader).locator("img").getAttribute("src"))!;
  expect((await reader.request.get(address)).status()).toBe(200);
  expect((await reader.request.get(address, { headers: { range: "bytes=0-9" } })).status()).toBe(206);
  await writer.goto(`${pageUrl("together")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();
  const hidden = await reader.request.get(address);
  const missing = await reader.request.get("/api/files/7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1/1");
  expect([hidden.status(), missing.status()]).toEqual([404, 404]);
  const text = async (response: typeof hidden) => (await response.text()).replace(/"requestId":"[^"]+"/, "");
  expect(await text(hidden)).toBe(await text(missing));
  const signedOut = await (await reader.context().browser()!.newContext()).request.get(address);
  expect(signedOut.status()).toBe(401);
});
