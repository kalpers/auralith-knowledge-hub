import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, organizations, templates } from "@/db/schema";
import { readContent, type PageContent } from "@/modules/pages/content";
import { createPage } from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";
import { STARTERS } from "@/modules/templates/starters";
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listScopeTemplates,
  listTemplatesForSpace,
  setStarterHidden,
  TemplateNameTakenError,
  updateTemplate,
} from "@/modules/templates/templates";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { draftRow, makePage, publish, write } from "../../helpers/pages";
import { createPersonalSpaceRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const ID = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const doc = (...content: unknown[]) => ({ type: "doc", content }) as PageContent;
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const task = { type: "taskList", content: [{ type: "taskItem", attrs: { id: ID, checked: false }, content: [p("do it")] }] };

let admin: Actor;
let sbuAdmin: Actor;
let editor: Actor;
let otherEditor: Actor;
let sbuId: string;
let spaceId: string;
let otherSpaceId: string;
let otherSbuSpaceId: string;

const auditRows = (targetId: string) =>
  db().select().from(auditEvents).where(eq(auditEvents.targetId, targetId)).orderBy(auditEvents.occurredAt);

beforeAll(async () => {
  const adminUser = await createUser({ admin: true });
  const sbuAdminUser = await createUser();
  const editorUser = await createUser();
  const otherEditorUser = await createUser();
  const sbu = await createSbuRow([], [sbuAdminUser]);
  sbuId = sbu.id;
  spaceId = (await createSpaceRow(sbu.id)).id;
  otherSpaceId = (await createSpaceRow(sbu.id)).id;
  otherSbuSpaceId = (await createSpaceRow((await createSbuRow()).id)).id;
  for (const space of [spaceId, otherSbuSpaceId]) await grant(space, { type: "user", id: editorUser.id }, "space.edit");
  await grant(otherSpaceId, { type: "user", id: otherEditorUser.id }, "space.edit");
  [admin, sbuAdmin, editor, otherEditor] = await Promise.all([adminUser, sbuAdminUser, editorUser, otherEditorUser].map(actorFor));
});

describe("making a page from a template (11.3, D19)", () => {
  it("copies the content into the draft, and changing or deleting the template leaves the page alone", async () => {
    const name = `Copy ${randomUUID()}`;
    const { id } = await createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId }, name, description: "", source: { from: "blank" } });
    const template = await getTemplate(db(), sbuAdmin, id);
    await updateTemplate(db(), sbuAdmin, { templateId: id, version: template.version, name, description: "", content: doc(p("First words"), task) });

    const { id: pageId } = await createPage(db(), editor, { spaceId, parentId: null, title: `From ${randomUUID()}`, template: { kind: "template", id } });
    const draft = await draftRow(pageId);
    const content = readContent(draft.content, draft.schemaVersion);
    expect(content.content[0]).toEqual(p("First words"));
    // Every task gets a new ID, as in a copy.
    expect(JSON.stringify(content)).not.toContain(ID);

    await updateTemplate(db(), sbuAdmin, { templateId: id, version: template.version + 1, name, description: "", content: doc(p("Changed")) });
    expect((await draftRow(pageId)).content).toEqual(draft.content);
    await deleteTemplate(db(), sbuAdmin, { templateId: id, version: template.version + 2 });
    expect((await draftRow(pageId)).content).toEqual(draft.content);

    // The page opens in live editing with the template's text, and publishes it.
    await publish(editor, pageId);

    const [created] = await db()
      .select({ details: auditEvents.details })
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, pageId), eq(auditEvents.event, "pages.created")));
    expect(created.details).toEqual({ templateId: id });
  });

  it("starts from a starter, with embeds no longer allowed turned into links", async () => {
    const { id: pageId } = await createPage(db(), editor, { spaceId, parentId: null, title: `Policy ${randomUUID()}`, template: { kind: "starter", key: "policy" } });
    expect((await draftRow(pageId)).content).toEqual(STARTERS.policy.content);

    // No site is allowed for this address, so the new page shows it as a link.
    const name = `Embeds ${randomUUID()}`;
    const { id } = await createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId }, name, description: "", source: { from: "blank" } });
    await updateTemplate(db(), sbuAdmin, { templateId: id, version: 1, name, description: "", content: doc({ type: "embed", attrs: { url: "https://not-allowed.example/a" } }) });
    const { id: second } = await createPage(db(), editor, { spaceId, parentId: null, title: `Embed ${randomUUID()}`, template: { kind: "template", id } });
    const text = JSON.stringify((await draftRow(second)).content);
    expect(text).toContain('"type":"link"');
    expect(text).not.toContain('"type":"embed"');
  });

  it("refuses a template from another space or SBU, and a hidden starter, as not found", async () => {
    const { id } = await createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId: otherSpaceId }, name: `Other ${randomUUID()}`, description: "", source: { from: "blank" } });
    const { id: sbuTemplate } = await createTemplate(db(), sbuAdmin, { target: { scope: "sbu", sbuId }, name: `SBU ${randomUUID()}`, description: "", source: { from: "blank" } });
    const make = (space: string, template: { kind: "template"; id: string } | { kind: "starter"; key: "decision" }) =>
      createPage(db(), editor, { spaceId: space, parentId: null, title: `Try ${randomUUID()}`, template });
    await expect(make(spaceId, { kind: "template", id })).rejects.toMatchObject({ code: "not_found" });
    await expect(make(otherSbuSpaceId, { kind: "template", id: sbuTemplate })).rejects.toMatchObject({ code: "not_found" });
    await expect(make(spaceId, { kind: "template", id: sbuTemplate })).resolves.toBeDefined();
    await expect(make(spaceId, { kind: "template", id: randomUUID() })).rejects.toMatchObject({ code: "not_found" });

    await setStarterHidden(db(), admin, { key: "decision", hidden: true });
    try {
      await expect(make(spaceId, { kind: "starter", key: "decision" })).rejects.toMatchObject({ code: "not_found" });
      const offered = await listTemplatesForSpace(db(), editor, spaceId);
      expect(offered.some(({ choice }) => choice === "starter:decision")).toBe(false);
      const [org] = await db().select({ version: organizations.version, hidden: organizations.hiddenStarterTemplates }).from(organizations);
      expect(org.hidden).toEqual(["decision"]);
    } finally {
      await setStarterHidden(db(), admin, { key: "decision", hidden: false });
    }
    // Nothing made the attempt half done.
    expect(await db().select().from(templates).where(eq(templates.id, id))).toHaveLength(1);
  });

  it("offers a space's, its SBU's and the organization's templates, then the starters", async () => {
    const tag = randomUUID().slice(0, 8);
    await createTemplate(db(), admin, { target: { scope: "organization" }, name: `Org ${tag}`, description: "", source: { from: "blank" } });
    await createTemplate(db(), sbuAdmin, { target: { scope: "sbu", sbuId }, name: `Sbu ${tag}`, description: "", source: { from: "blank" } });
    await createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId }, name: `Space ${tag}`, description: "", source: { from: "blank" } });
    await createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId: otherSpaceId }, name: `Elsewhere ${tag}`, description: "", source: { from: "blank" } });
    const offered = (await listTemplatesForSpace(db(), editor, spaceId)).filter(({ name, group }) => name.endsWith(tag) || group === "starter");
    expect(offered.map(({ name, group }) => [group, name.replace(` ${tag}`, "")])).toEqual([
      ["space", "Space"],
      ["sbu", "Sbu"],
      ["organization", "Org"],
      ...Object.values(STARTERS).map(({ name }) => ["starter", name]),
    ]);
    // The other space's editor sees the SBU's and organization's, not this space's.
    const elsewhere = await listTemplatesForSpace(db(), otherEditor, otherSpaceId);
    expect(elsewhere.filter(({ name }) => name.endsWith(tag)).map(({ group }) => group)).toEqual(["space", "sbu", "organization"]);
  });

  it("offers a personal space its own and the organization's, and its owner manages its own", async () => {
    const owner = await createUser();
    const personal = await createPersonalSpaceRow(owner);
    const actor = await actorFor(owner);
    const name = `Mine ${randomUUID()}`;
    await createTemplate(db(), actor, { target: { scope: "space", spaceId: personal.id }, name, description: "", source: { from: "blank" } });
    const offered = await listTemplatesForSpace(db(), actor, personal.id);
    expect(offered.find((item) => item.name === name)?.group).toBe("space");
    expect(offered.some(({ group }) => group === "sbu")).toBe(false);
  });
});

describe("templates", () => {
  it("keeps names unique in a scope whatever their case, and allows them in another", async () => {
    const name = `Unique ${randomUUID()}`;
    await createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId }, name, description: "", source: { from: "blank" } });
    await expect(
      createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId }, name: name.toUpperCase(), description: "", source: { from: "blank" } }),
    ).rejects.toBeInstanceOf(TemplateNameTakenError);
    await expect(
      createTemplate(db(), sbuAdmin, { target: { scope: "space", spaceId: otherSpaceId }, name, description: "", source: { from: "blank" } }),
    ).resolves.toBeDefined();
  });

  it("refuses a save made from an older copy, and files in the content", async () => {
    const name = `Conflict ${randomUUID()}`;
    const { id } = await createTemplate(db(), sbuAdmin, { target: { scope: "sbu", sbuId }, name, description: "", source: { from: "blank" } });
    await updateTemplate(db(), sbuAdmin, { templateId: id, version: 1, name, description: "One", content: doc(p("one")) });
    await expect(updateTemplate(db(), sbuAdmin, { templateId: id, version: 1, name, description: "Two", content: doc(p("two")) })).rejects.toMatchObject({ code: "conflict" });
    await expect(
      updateTemplate(db(), sbuAdmin, { templateId: id, version: 2, name, description: "", content: doc({ type: "media", attrs: { fileId: ID, number: 1, shown: "image" } }) }),
    ).rejects.toMatchObject({ code: "validation_failed" });
    expect((await getTemplate(db(), sbuAdmin, id)).description).toBe("One");
  });

  it("saves a page's published version, leaving files and drafts out (D17)", async () => {
    const page = await makePage(editor, spaceId);
    const file = await upload(testDisk(), editor, page.id, "image bytes", { name: "a.txt", place: "editor" });
    await write(editor, page.id, doc(p("Published words"), { type: "media", attrs: { fileId: file.fileId, number: file.number, shown: "file" } }));
    await publish(editor, page.id);
    await write(editor, page.id, doc(p("Draft words")));
    const { id, leftOut } = await createTemplate(db(), sbuAdmin, {
      target: { scope: "space", spaceId },
      name: `Saved ${randomUUID()}`,
      description: "",
      source: { from: "page", pageId: page.id },
    });
    expect(leftOut).toBe(1);
    const text = JSON.stringify((await getTemplate(db(), sbuAdmin, id)).content);
    expect(text).toContain("Published words");
    expect(text).not.toContain("Draft words");
    expect(text).not.toContain(file.fileId);
  });

  it("audits scope and source, never the name or content (D20)", async () => {
    const name = `Audited zqxname ${randomUUID()}`;
    const { id } = await createTemplate(db(), admin, { target: { scope: "organization" }, name, description: "zqxdescription", source: { from: "starter", key: "how-to" } });
    await updateTemplate(db(), admin, { templateId: id, version: 1, name, description: "", content: doc(p("zqxcontent")) });
    await deleteTemplate(db(), admin, { templateId: id, version: 2 });
    const rows = await auditRows(id);
    expect(rows.map(({ event, details }) => [event, details])).toEqual([
      ["templates.created", { scope: "organization", from: "starter" }],
      ["templates.updated", { scope: "organization" }],
      ["templates.deleted", { scope: "organization" }],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/zqx/);
  });

  it("lists the starters with their hidden state for organization admins", async () => {
    const { starters } = await listScopeTemplates(db(), admin, { scope: "organization" });
    expect(starters.map(({ key }) => key)).toEqual(Object.keys(STARTERS));
    expect(starters.every(({ hidden }) => hidden === false)).toBe(true);
  });
});
