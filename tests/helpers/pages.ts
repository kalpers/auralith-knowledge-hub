import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import * as Y from "yjs";

import { getDatabase } from "../../src/db";
import { pageDrafts, pageRestrictionMembers, pageRestrictions, pages } from "../../src/db/schema";
import type { PageContent } from "../../src/modules/pages/content";
import { fillDocument } from "../../src/modules/collaboration/live-document";
import { loadLiveDraft, storeLiveDraft } from "../../src/modules/collaboration/live-drafts";
import { CONTENT_FIELD, TITLE_FIELD } from "../../src/modules/collaboration/live-protocol";
import { createPage, publishPage } from "../../src/modules/pages/pages";
import type { Actor } from "../../src/modules/permissions/authorize";

export const key = () => randomUUID();

export const contentOf = (value: string): PageContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
});

export async function pageRow(id: string) {
  return (await getDatabase().select().from(pages).where(eq(pages.id, id)))[0];
}

export async function draftRow(pageId: string) {
  return (
    await getDatabase().select().from(pageDrafts).where(eq(pageDrafts.pageId, pageId))
  )[0];
}

export async function publish(actor: Actor, pageId: string) {
  return publishPage(getDatabase(), actor, {
    pageId,
    note: null,
    key: key(),
  });
}

/** Edits the draft as the collaboration process would for a connected editor. */
export async function write(actor: Actor, pageId: string, content: PageContent, title?: string) {
  const { generation } = await draftRow(pageId);
  const document = new Y.Doc();
  const last = await loadLiveDraft(getDatabase(), { pageId, generation }, document);
  if (!last) throw new Error("No draft");
  const [body, heading] = [document.getXmlFragment(CONTENT_FIELD), document.getText(TITLE_FIELD)];
  const before = heading.toString();
  body.delete(0, body.length);
  heading.delete(0, before.length);
  fillDocument(document, title ?? before, content);
  await storeLiveDraft(getDatabase(), { pageId, generation }, document, last, [actor.userId]);
}

export async function edit(actor: Actor, pageId: string, value: string, title?: string) {
  await write(actor, pageId, contentOf(value), title);
}

/** Created through the commands, so it is complete. */
export async function makePage(
  actor: Actor,
  spaceId: string,
  options: { parentId?: string; title?: string; published?: boolean } = {},
) {
  const title = options.title ?? `Page ${randomUUID()}`;
  const { id } = await createPage(getDatabase(), actor, {
    spaceId,
    parentId: options.parentId ?? null,
    title,
  });
  if (options.published !== false) await publish(actor, id);
  return pageRow(id);
}

/** Inserted directly, so it may exclude anyone. */
export async function restrict(
  page: { id: string; organizationId: string; ownerUserId: string },
  kind: "view" | "edit",
  members: { userId?: string; groupId?: string }[],
  source: "own" | "kept" = "own",
) {
  const [restriction] = await getDatabase()
    .insert(pageRestrictions)
    .values({
      organizationId: page.organizationId,
      pageId: page.id,
      kind,
      source,
      setByUserId: page.ownerUserId,
    })
    .returning();
  for (const member of members) {
    await getDatabase()
      .insert(pageRestrictionMembers)
      .values({ organizationId: page.organizationId, restrictionId: restriction.id, ...member });
  }
  return restriction;
}
