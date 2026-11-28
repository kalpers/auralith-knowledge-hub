import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { searchEntries, spaces } from "@/db/schema";
import type { PageContent } from "@/modules/pages/content";
import type { MacroResult } from "@/modules/pages/macros";
import { getPage } from "@/modules/pages/pages";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import { compareVersions, getVersion } from "@/modules/versions/versions";

import { actorFor, createUser } from "../../helpers/accounts";
import { makePage, pageRow, publish, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const doc = (...content: unknown[]) => ({ type: "doc", content }) as PageContent;
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const include = (pageId: string) => ({ type: "includePage", attrs: { pageId } });

let editor: Actor;
let reader: Actor;
let spaceId: string;
let archivedSpaceId: string;

async function macrosOn(actor: Actor, page: { spaceId: string; slug: string }): Promise<MacroResult[]> {
  const result = await getPage(db(), actor, page);
  if ("redirectTo" in result) throw new Error("Redirected");
  return result.macros ?? [];
}

async function pageWith(content: PageContent, options: { parentId?: string; space?: string } = {}) {
  const page = await makePage(editor, options.space ?? spaceId, { parentId: options.parentId, title: `Macros ${randomUUID()}` });
  await write(editor, page.id, content);
  await publish(editor, page.id);
  return pageRow(page.id);
}

beforeAll(async () => {
  const editorUser = await createUser({ name: "Macro Editor" });
  const readerUser = await createUser();
  const sbu = await createSbuRow();
  spaceId = (await createSpaceRow(sbu.id)).id;
  archivedSpaceId = (await createSpaceRow(sbu.id)).id;
  for (const space of [spaceId, archivedSpaceId]) {
    await grant(space, { type: "user", id: editorUser.id }, "space.edit", "space.delete");
    await grant(space, { type: "user", id: readerUser.id }, "space.view");
  }
  [editor, reader] = await Promise.all([editorUser, readerUser].map(actorFor));
});

describe("include page (D7)", () => {
  it("shows another page one level deep, its own macros acting for it", async () => {
    const third = await pageWith(doc(p("Third words")));
    const second = await pageWith(doc(p("Second words zqxincluded"), include(third.id), { type: "childPages", attrs: { depth: 1 } }));
    await pageWith(doc(p("child of second")), { parentId: second.id });
    const host = await pageWith(doc(p("Host words"), include(second.id)));

    const [shown] = await macrosOn(reader, host);
    expect(shown).toMatchObject({ type: "includePage", state: "shown", page: { title: second.title } });
    if (shown.type !== "includePage" || shown.state !== "shown") throw new Error("Not shown");
    expect(shown.page.macros[0]).toEqual({ type: "includePage", state: "link", pageId: third.id, title: third.title, path: `/spaces/${spaceId}/pages/${encodeURIComponent(third.slug)}` });
    expect(shown.page.macros[1]).toMatchObject({ type: "childPages", pages: [{ title: expect.stringMatching(/^Macros /) }] });

    // The host's search row holds its own words only (C3).
    const [row] = await db()
      .select({ body: searchEntries.body })
      .from(searchEntries)
      .where(and(eq(searchEntries.pageId, host.id), eq(searchEntries.kind, "page")));
    expect(row.body).toContain("Host words");
    expect(row.body).not.toContain("zqxincluded");
  });

  it("gives the same note for missing, trashed and never-published pages, and refuses itself", async () => {
    const trashed = await pageWith(doc(p("gone")));
    await trashPage(db(), editor, { pageId: trashed.id, expectedVersion: (await pageRow(trashed.id)).version });
    const unpublished = await makePage(editor, spaceId, { published: false });
    const host = await pageWith(doc(include(randomUUID()), include(trashed.id), include(unpublished.id)));
    await write(editor, host.id, doc(include(randomUUID()), include(trashed.id), include(unpublished.id), include(host.id)));
    await publish(editor, host.id);
    const results = await macrosOn(editor, await pageRow(host.id));
    expect(results).toEqual([
      { type: "includePage", state: "missing" },
      { type: "includePage", state: "missing" },
      { type: "includePage", state: "missing" },
      { type: "includePage", state: "self" },
    ]);
  });
});

describe("lists", () => {
  it("lists child pages to the chosen depth", async () => {
    const host = await pageWith(doc({ type: "childPages", attrs: { depth: 2 } }));
    const child = await pageWith(doc(p("c")), { parentId: host.id });
    const grandchild = await pageWith(doc(p("g")), { parentId: child.id });
    await pageWith(doc(p("too deep")), { parentId: grandchild.id });
    const [result] = await macrosOn(reader, host);
    expect(result).toMatchObject({
      type: "childPages",
      pages: [{ title: child.title, children: [{ title: grandchild.title, children: [] }] }],
    });
  });

  it("leaves archived spaces out of all spaces, newest publish first", async () => {
    const archived = await pageWith(doc(p("old")), { space: archivedSpaceId });
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, archivedSpaceId));
    const first = await pageWith(doc(p("first")));
    const second = await pageWith(doc(p("second")));
    const host = await pageWith(doc({ type: "recentPages", attrs: { scope: "all", limit: 50 } }, { type: "recentPages", attrs: { scope: "space", limit: 2 } }));
    const [everywhere, here] = await macrosOn(reader, host);
    if (everywhere.type !== "recentPages" || here.type !== "recentPages") throw new Error("Wrong type");
    const ids = everywhere.pages.map(({ id }) => id);
    expect(ids).not.toContain(archived.id);
    expect(ids).not.toContain(host.id);
    expect(ids.indexOf(second.id)).toBeLessThan(ids.indexOf(first.id));
    expect(here.pages.map(({ id }) => id)).toEqual([second.id, first.id]);
    expect(here.pages[0].publishedBy).toBe("Macro Editor");
  });
});

describe("history (C2, D11)", () => {
  it("works out macros on an old version, and compares them by their settings", async () => {
    const host = await pageWith(doc({ type: "childPages", attrs: { depth: 1 } }));
    await write(editor, host.id, doc({ type: "childPages", attrs: { depth: 2 } }));
    await publish(editor, host.id);
    // Version 1 is the empty page that was made first.
    const old = await getVersion(db(), reader, { spaceId, slug: host.slug, number: 2 });
    expect(old.references.macros).toEqual([{ type: "childPages", pages: [] }]);
    const compared = await compareVersions(db(), reader, { spaceId, slug: host.slug, numbers: [2, 3] });
    expect(compared.references.macros).toBeUndefined();
    expect(compared.comparison.changed).toBe(true);
  });
});
