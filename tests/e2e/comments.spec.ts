import { execFileSync } from "node:child_process";

import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

import { testWebProcessEnv } from "../../src/config/tooling-env";

const PASSWORD = "correct horse battery";

// Tests share one database and build on each other. A retry would find the accounts already there.
test.describe.configure({ mode: "serial", retries: 0 });

let admin: Page;
let lead: Page; // SBU and space admin
let writer: Page;
let editor: Page; // A second person editing
let commenter: Page; // From another SBU, with view and comment
let reader: Page; // From a third SBU, with view only
let spaceUrl: string;

async function acceptAndSignIn(browser: Browser, link: string, email: string, viewport?: { width: number; height: number }) {
  const page = await (await browser.newContext(viewport && { viewport })).newPage();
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

async function invite(browser: Browser, sbu: string, name: string, email: string, viewport?: { width: number; height: number }) {
  await openSbu(admin, sbu);
  const form = admin.locator("form", { has: admin.getByRole("button", { name: "Add or invite" }) });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByRole("button", { name: "Add or invite" }).click();
  const link = await admin.getByLabel("Link", { exact: true }).inputValue();
  return acceptAndSignIn(browser, link, email, viewport);
}

const pageUrl = (slug: string) => `${spaceUrl}/pages/${slug}`;
const textOf = (page: Page) => page.getByRole("textbox", { name: "Page text" });
const comments = (page: Page) => page.getByRole("region", { name: "Comments", exact: true });
const thread = (page: Page, name: string | RegExp) => page.getByRole("article", { name });
const notice = (page: Page, text: string) => page.getByRole("listitem", { name: text, exact: true });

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

async function openEditor(page: Page, slug: string) {
  await page.goto(`${pageUrl(slug)}/edit`);
  await expect(textOf(page)).toBeVisible();
  await expect(page.getByText("All changes saved.")).toBeVisible();
}

/** Selects text the way a person drags across it, or puts the cursor before it. */
async function select(page: Page, within: Locator, text: string, collapsed = false) {
  await within.evaluate((root, [wanted, before]) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(wanted);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, before ? at : at + wanted.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    throw new Error(`Not found: ${wanted}`);
  }, [text, collapsed] as const);
}

async function write(page: Page, box: string, text: string, submit: string) {
  const field = page.getByRole("textbox", { name: box, exact: true });
  await field.click();
  await page.keyboard.type(text);
  await page.getByRole("button", { name: submit, exact: true }).click();
}

/** The worker runs every 5 seconds. */
async function expectNotice(page: Page, text: string) {
  await expect(async () => {
    await page.goto("/notifications");
    await expect(notice(page, text)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 25_000 });
}

test.beforeAll(async ({ browser }) => {
  // Six sign-ins and five invitations through the screens take about 37 s on Windows.
  test.setTimeout(90_000);
  const run = (script: string, ...args: string[]) =>
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", script, ...args], {
      env: testWebProcessEnv("dev"),
      encoding: "utf8",
    });
  run("tests/helpers/reset-accounts.ts");
  const output = run("src/cli/create-admin.ts", "--email", "pat6@example.com", "--name", "Pat Admin");
  admin = await acceptAndSignIn(browser, /http\S+/.exec(output)![0], "pat6@example.com");
  for (const name of ["Authors", "Reviewers", "Lookers"]) {
    await admin.goto("/sbus");
    await admin.getByLabel("Name").fill(name);
    await admin.getByRole("button", { name: "Create SBU" }).click();
    await expect(admin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  lead = await invite(browser, "Authors", "Lou Lead", "lou6@example.com");
  writer = await invite(browser, "Authors", "Wes Writer", "wes6@example.com");
  editor = await invite(browser, "Authors", "Eve Editor", "eve6@example.com");
  // On a phone (3.11).
  commenter = await invite(browser, "Reviewers", "Cam Commenter", "cam6@example.com", { width: 390, height: 844 });
  reader = await invite(browser, "Lookers", "Rae Reader", "rae6@example.com");
  await openSbu(admin, "Authors");
  await admin
    .getByRole("listitem", { name: "Lou Lead" })
    .getByRole("button", { name: "Make SBU administrator" })
    .click();
  await expect(admin.getByText("(lou6@example.com), admin, active")).toBeVisible();
  await openSbu(lead, "Authors");
  await lead.getByLabel("Space name").fill("Drafting room");
  await lead.getByRole("button", { name: "Create space" }).click();
  await lead.getByRole("link", { name: "Drafting room" }).click();
  await expect(lead.getByRole("heading", { name: "Drafting room" })).toBeVisible();
  spaceUrl = new URL(lead.url()).pathname;
  await lead.goto(`${spaceUrl}/settings`);
  const reviewers = lead.getByRole("listitem", { name: "Give access: Reviewers" });
  await reviewers.getByLabel("Comment").check();
  await reviewers.getByRole("button", { name: "Give access to Reviewers" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Reviewers", exact: true })).toContainText("View, Comment");
  await lead.getByRole("button", { name: "Give access to Lookers" }).click();
  await expect(lead.getByRole("listitem", { name: "Access: Lookers", exact: true })).toBeVisible();
});

test("a commenter comments on a page, the writer is told and replies, and a reader only reads", async () => {
  await create("Proposal", "The quick brown fox jumps over the lazy dog");
  await commenter.goto(pageUrl("proposal"));
  await write(commenter, "New comment", "Is the dog really lazy?", "Add comment");
  const asked = thread(commenter, "Comment by Cam Commenter");
  await expect(asked).toContainText("Is the dog really lazy?");

  await expectNotice(writer, "Cam Commenter commented on Proposal");
  await expect(notice(writer, "Cam Commenter commented on Proposal")).toContainText("Is the dog really lazy?");
  await notice(writer, "Cam Commenter commented on Proposal").getByRole("button", { name: "Open" }).click();
  await expect(writer.getByRole("heading", { name: "Proposal", level: 1 })).toBeVisible();
  const mine = thread(writer, "Comment by Cam Commenter");
  await mine.getByRole("button", { name: "Reply" }).click();
  await write(writer, "Reply", "Very lazy.", "Send reply");
  await expect(mine).toContainText("Very lazy.");
  await expectNotice(commenter, "Wes Writer replied to a comment thread on Proposal");

  await reader.goto(pageUrl("proposal"));
  await expect(thread(reader, "Comment by Cam Commenter")).toContainText("Very lazy.");
  await expect(reader.getByText("You can read comments here, but not add them.")).toBeVisible();
  await expect(reader.getByRole("textbox", { name: "New comment" })).toHaveCount(0);
  await expect(thread(reader, "Comment by Cam Commenter").getByRole("button", { name: "Reply" })).toHaveCount(0);
});

test("a commenter's inline comment, on a phone, follows its text through another person's edits and a publish", async () => {
  await commenter.goto(pageUrl("proposal"));
  await select(commenter, commenter.getByRole("article", { name: "Page content" }), "brown fox");
  await commenter.getByRole("button", { name: "Comment on the selected text" }).click();
  await write(commenter, "Comment on the selected text", "Which fox?", "Comment");
  const inline = thread(commenter, 'Comment on "brown fox"');
  await expect(inline).toContainText("Which fox?");
  await expect(commenter.locator("mark.comment-mark")).toHaveText("brown fox");

  // The editor marks it in the draft, and someone else edits before it.
  await openEditor(writer, "proposal");
  await expect(writer.locator('.ProseMirror [data-comment]')).toHaveText("brown fox");
  await openEditor(editor, "proposal");
  // Before its first letter.
  await textOf(editor).getByText(/The quick/).click({ position: { x: 1, y: 8 } });
  await editor.keyboard.type("Today, ");
  await expect(editor.getByText("All changes saved.")).toBeVisible();
  // Wes still has the editor open (4.7).
  await editor.getByRole("button", { name: "Publish" }).click();
  await editor.getByRole("button", { name: "Publish anyway" }).click();
  await expect(editor.getByRole("heading", { name: "Proposal", level: 1 })).toBeVisible();

  await commenter.reload();
  await expect(commenter.getByRole("article", { name: "Page content" })).toContainText("Today, The quick brown fox");
  await expect(commenter.locator("mark.comment-mark")).toHaveText("brown fox");
  await expect(commenter.getByRole("region", { name: "Inline comments: On the text" })).toContainText("Which fox?");
  // Clicking the highlight finds the thread.
  await commenter.locator("mark.comment-mark").click();
  await expect(inline).toHaveAttribute("data-active", "");
});

test("an editor's comment on the draft stays hidden from others until published", async () => {
  await openEditor(writer, "proposal");
  await textOf(writer).click();
  await writer.keyboard.press("ControlOrMeta+End");
  await writer.keyboard.type(" Secret ending.");
  await expect(writer.getByText("All changes saved.")).toBeVisible();
  await select(writer, textOf(writer), "Secret ending");
  await writer.getByRole("button", { name: "Comment on the selected text" }).click();
  await write(writer, "Comment on the selected text", "Should we keep this?", "Comment");
  const draftThread = thread(writer, 'Comment on "Secret ending"');
  await expect(draftThread).toContainText("Should we keep this?");
  await expect(writer.locator('.ProseMirror [data-comment]').last()).toHaveText("Secret ending");
  await expect(writer.getByText("All changes saved.")).toBeVisible();

  for (const page of [commenter, reader]) {
    await page.goto(pageUrl("proposal"));
    await expect(page.getByText("Should we keep this?")).toHaveCount(0);
    await expect(page.getByText("Secret ending")).toHaveCount(0);
  }
  await editor.goto(pageUrl("proposal"));
  await expect(editor.getByRole("region", { name: "Inline comments: On unpublished text" })).toContainText("Should we keep this?");

  await writer.getByRole("button", { name: "Publish" }).click();
  await expect(writer.getByRole("heading", { name: "Proposal", level: 1 })).toBeVisible();
  await reader.reload();
  await expect(thread(reader, 'Comment on "Secret ending"')).toContainText("Should we keep this?");
});

test("deleting the commented text leaves the thread detached, with its quote", async () => {
  await openEditor(writer, "proposal");
  await textOf(writer).click();
  await writer.keyboard.press("ControlOrMeta+a");
  await writer.keyboard.type("A different text altogether");
  await publish(writer, "Proposal");
  await commenter.goto(pageUrl("proposal"));
  const detached = commenter.getByRole("region", { name: "Inline comments: Detached" });
  await expect(detached.getByRole("article", { name: 'Comment on "brown fox"' })).toContainText(
    "The text this was on has been changed or deleted.",
  );
  await expect(commenter.locator("mark.comment-mark")).toHaveCount(0);
});

test("anyone who can comment resolves and reopens an inline thread", async () => {
  await create("Checklist", "Bring the maps and the compass");
  await commenter.goto(pageUrl("checklist"));
  await select(commenter, commenter.getByRole("article", { name: "Page content" }), "compass");
  await commenter.getByRole("button", { name: "Comment on the selected text" }).click();
  await write(commenter, "Comment on the selected text", "Which one?", "Comment");
  await expect(commenter.locator("mark.comment-mark")).toHaveText("compass");

  await writer.goto(pageUrl("checklist"));
  await thread(writer, 'Comment on "compass"').getByRole("button", { name: "Resolve" }).click();
  const resolved = writer.getByRole("region", { name: "Inline comments: Resolved" });
  await expect(resolved).toContainText("Resolved by Wes Writer.");
  await expect(writer.locator("mark.comment-mark")).toHaveCount(0);
  await commenter.reload();
  await thread(commenter, 'Comment on "compass"').getByRole("button", { name: "Reopen" }).click();
  await expect(commenter.getByRole("region", { name: "Inline comments: On the text" })).toContainText("Which one?");
  await expect(commenter.locator("mark.comment-mark")).toHaveText("compass");
});

test("authors edit and delete their own comments, and a space admin deletes anyone's", async () => {
  await commenter.goto(pageUrl("checklist"));
  await write(commenter, "New comment", "Typo here", "Add comment");
  const own = thread(commenter, "Comment by Cam Commenter");
  await own.getByRole("button", { name: "Edit" }).click();
  const box = commenter.getByRole("textbox", { name: "Edit comment", exact: true });
  await box.click();
  await commenter.keyboard.press("ControlOrMeta+a");
  await commenter.keyboard.type("Fixed text");
  await commenter.getByRole("button", { name: "Save", exact: true }).click();
  await expect(own).toContainText("Fixed text");
  await expect(own).toContainText("(edited");

  await writer.goto(pageUrl("checklist"));
  const theirs = thread(writer, "Comment by Cam Commenter");
  await expect(theirs.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(theirs.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await theirs.getByRole("button", { name: "Reply" }).click();
  await write(writer, "Reply", "Thanks", "Send reply");
  await expect(theirs).toContainText("Thanks");

  await lead.goto(pageUrl("checklist"));
  const moderated = thread(lead, "Comment by Cam Commenter");
  await moderated.getByRole("listitem", { name: "Comment by Cam Commenter" }).getByRole("button", { name: "Delete" }).click();
  await expect(lead.getByText("Delete Cam Commenter's comment? This is recorded. Replies stay.")).toBeVisible();
  await lead.getByRole("button", { name: "Delete comment" }).click();
  await expect(lead.getByText("Comment deleted.")).toBeVisible();
  await expect(lead.getByText("Thanks")).toBeVisible();
  await expect(lead.getByText("Fixed text")).toHaveCount(0);

  await writer.reload();
  const reply = writer.getByRole("listitem", { name: "Comment by Wes Writer" });
  await reply.getByRole("button", { name: "Delete" }).click();
  await writer.getByRole("button", { name: "Delete comment" }).click();
  await expect(writer.getByText("Thanks")).toHaveCount(0);
  await expect(thread(writer, /Comment by/)).toHaveCount(0);
});

test("reactions on pages and comments are added, named and taken back", async () => {
  await commenter.goto(pageUrl("checklist"));
  const pageReactions = commenter.getByRole("list", { name: "Reactions to this page" });
  await pageReactions.getByRole("button", { name: "React" }).click();
  await commenter.getByRole("button", { name: "React with 🎉" }).click();
  await expect(pageReactions.getByRole("button", { name: "🎉 1, from Cam Commenter" })).toHaveAttribute("aria-pressed", "true");

  await writer.goto(pageUrl("checklist"));
  const onComment = writer.getByRole("list", { name: "Reactions to comment by Cam Commenter" });
  await onComment.getByRole("button", { name: "React" }).click();
  await writer.getByLabel("Find an emoji").fill("thumbs up");
  await writer.getByRole("button", { name: /React with thumbs up/ }).first().click();
  await expect(onComment.getByRole("button", { name: /^👍 1, from Wes Writer$/ })).toBeVisible();
  await writer.getByRole("list", { name: "Reactions to this page" }).getByRole("button", { name: "🎉 1, from Cam Commenter" }).click();
  await expect(writer.getByRole("list", { name: "Reactions to this page" }).getByRole("button", { name: "🎉 2, from Cam Commenter, Wes Writer" })).toBeVisible();

  await reader.goto(pageUrl("checklist"));
  const seen = reader.getByRole("list", { name: "Reactions to this page" });
  await expect(seen.getByRole("button", { name: "🎉 2, from Cam Commenter, Wes Writer" })).toBeDisabled();
  await expect(seen.getByRole("button", { name: "React" })).toHaveCount(0);

  await commenter.reload();
  await pageReactions.getByRole("button", { name: /^🎉 2/ }).click();
  await expect(pageReactions.getByRole("button", { name: "🎉 1, from Wes Writer" })).toHaveAttribute("aria-pressed", "false");
});

test("a restricted page's comments and notices are gone for those it excludes", async () => {
  await commenter.goto(pageUrl("checklist"));
  await write(commenter, "New comment", "Last word", "Add comment");
  await expect(comments(commenter)).toContainText("Last word");
  await writer.goto(`${pageUrl("checklist")}/restrictions`);
  await writer.getByRole("button", { name: "Restrict viewing" }).click();
  await expect(writer.getByText("Restriction saved.")).toBeVisible();
  const response = await commenter.goto(pageUrl("checklist"));
  expect(response!.status()).toBe(404);
  await expect(commenter.getByText("Last word")).toHaveCount(0);
  await commenter.goto("/notifications");
  await expect(commenter.getByText("Checklist")).toHaveCount(0);
});
