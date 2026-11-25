import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { getDatabase } from "../../src/db";
import { pageDrafts, pageRestrictionMembers, pageRestrictions, pages } from "../../src/db/schema";
import type { PageContent } from "../../src/modules/pages/content";
import { createPage, publishPage, saveDraft } from "../../src/modules/pages/pages";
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
    expectedVersion: (await draftRow(pageId)).version,
    note: null,
    key: key(),
  });
}

export async function edit(actor: Actor, pageId: string, value: string, title?: string) {
  const draft = await draftRow(pageId);
  await saveDraft(getDatabase(), actor, {
    pageId,
    title: title ?? draft.title,
    content: contentOf(value),
    expectedVersion: draft.version,
  });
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
