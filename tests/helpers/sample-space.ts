import { eq } from "drizzle-orm";

import { loadLocalEnv, switchToTestDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { sbus, users } from "../../src/db/schema";
import type { PageContent } from "../../src/modules/pages/content";
import { addPageComment, replyToThread } from "../../src/modules/comments/comments";
import { trashPage } from "../../src/modules/pages/trash";
import { addLabels } from "../../src/modules/search/labels";
import { createSpace } from "../../src/modules/spaces/spaces";
import { createTemplate } from "../../src/modules/templates/templates";
import { actorFor } from "./accounts";
import { edit, key, makePage, pageRow, publish, write } from "./pages";
import { createGroupRow, createSbuRow } from "./spaces";

/**
 * Makes an SBU with the given person as its admin, and a space with pages using most kinds of
 * content, for the look and accessibility tests (Phase 16). Test database only. Prints the IDs of
 * what it made, as JSON.
 */
const text = (value: string, ...marks: unknown[]) =>
  marks.length ? { type: "text", text: value, marks } : { type: "text", text: value };
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const heading = (level: number, value: string) => ({ type: "heading", attrs: { level }, content: [text(value)] });
const item = (...content: unknown[]) => ({ type: "listItem", content: [p(...content)] });
const cell = (value: string, color?: string) => ({
  type: "tableCell",
  ...(color && { attrs: { color } }),
  content: [p(text(value))],
});
const header = (value: string) => ({ type: "tableHeader", content: [p(text(value))] });
const status = (label: string, color: string) => ({ type: "status", attrs: { label, color } });

const CONTENT = {
  type: "doc",
  content: [
    p(
      text("This guide explains how the team plans, ships and reviews releases. It is "),
      text("reviewed every quarter", { type: "bold" }),
      text(" and kept short on purpose. Status: "),
      status("In progress", "blue"),
      text(" "),
      status("Approved", "green"),
    ),
    { type: "panel", attrs: { kind: "info" }, content: [p(text("Ask in the release channel before changing a date."))] },
    heading(1, "Before a release"),
    p(
      text("Check the "),
      text("open issues", { type: "highlight", attrs: { color: "yellow" } }),
      text(", confirm the "),
      text("version number", { type: "code" }),
      text(" and tell support. Text can be "),
      text("red", { type: "textColor", attrs: { color: "red" } }),
      text(", "),
      text("green", { type: "textColor", attrs: { color: "green" } }),
      text(" or "),
      text("purple", { type: "textColor", attrs: { color: "purple" } }),
      text("."),
    ),
    { type: "bulletList", content: [item(text("Freeze the main branch")), item(text("Run the full test suite")), item(text("Write the release notes"))] },
    {
      type: "taskList",
      content: [
        { type: "taskItem", attrs: { checked: true }, content: [p(text("Book the release window"))] },
        { type: "taskItem", attrs: { checked: false }, content: [p(text("Update the changelog"))] },
      ],
    },
    { type: "panel", attrs: { kind: "warning" }, content: [p(text("Never release on a Friday afternoon."))] },
    heading(2, "Who does what"),
    {
      type: "table",
      content: [
        { type: "tableRow", content: [header("Role"), header("Owns"), header("Backup")] },
        { type: "tableRow", content: [cell("Release lead"), cell("The date and go decision", "green"), cell("Engineering manager")] },
        { type: "tableRow", content: [cell("Support"), cell("Customer notice", "yellow"), cell("Product")] },
      ],
    },
    heading(2, "Commands"),
    { type: "codeBlock", attrs: { language: "typescript" }, content: [text('const release = await plan({ version: "2.4.0" });\n// Ship it\nawait release.start();\n')] },
    { type: "blockquote", content: [p(text("A calm release is a prepared release."))] },
    { type: "diagram", attrs: { code: "flowchart LR\n  Plan --> Build --> Check --> Ship", description: "Plan, build, check, then ship" } },
    { type: "panel", attrs: { kind: "success" }, content: [p(text("Done? Close the release issue."))] },
    { type: "panel", attrs: { kind: "error" }, content: [p(text("A failed check stops the release."))] },
  ],
} as unknown as PageContent;

async function main() {
  loadLocalEnv();
  switchToTestDatabase();
  const email = process.argv[2];
  const [user] = await getDatabase().select().from(users).where(eq(users.email, email));
  if (!user) throw new Error("No such person");
  const actor = await actorFor(user);
  const sbu = await createSbuRow([], [user]);
  await getDatabase().update(sbus).set({ name: "Product" }).where(eq(sbus.id, sbu.id));
  const spaceId = await createSpace(getDatabase(), actor, {
    sbuId: sbu.id,
    name: "Release handbook",
    description: "How the product team plans, ships and reviews releases.",
  });
  const guide = await makePage(actor, spaceId, { title: "Release guide", published: false });
  await write(actor, guide.id, CONTENT);
  await publish(actor, guide.id);
  for (const title of ["Checklist", "Rollback plan"]) {
    await makePage(actor, spaceId, { title, parentId: guide.id });
  }
  const notes = await makePage(actor, spaceId, { title: "Release notes" });
  await makePage(actor, spaceId, { title: "Version 2.3", parentId: notes.id });
  await makePage(actor, spaceId, { title: "Ideas", published: false });
  // A second version to compare, a label, comments, a template, a group and a page in the trash.
  await edit(actor, notes.id, "Version 2.4 is out. It fixes the export of long tables.");
  await publish(actor, notes.id);
  await addLabels(getDatabase(), actor, { pageId: guide.id, names: ["releases", "process"] });
  const comment = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  const { threadId } = await addPageComment(getDatabase(), actor, { pageId: guide.id, body: comment("Should we add a step for the status page?"), key: key() });
  await replyToThread(getDatabase(), actor, { threadId, body: comment("Yes, under Before a release."), key: key() });
  const template = await createTemplate(getDatabase(), actor, {
    target: { scope: "space", spaceId },
    name: "Release plan",
    description: "Dates, owners and checks for one release.",
    source: { from: "page", pageId: guide.id },
  });
  const group = await createGroupRow(null, [user]);
  const old = await makePage(actor, spaceId, { title: "Old checklist" });
  await trashPage(getDatabase(), actor, { pageId: old.id, expectedVersion: (await pageRow(old.id)).version });
  console.log(JSON.stringify({ spaceId, sbuId: sbu.id, userId: user.id, groupId: group.id, templateId: template.id }));
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
