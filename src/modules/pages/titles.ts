import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";

import { pages, pageSlugs } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

const MAX_SLUG = 100;

/** The address form of a title, in any language. Empty when it has no letters or digits. */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFC")
    .replace(/['’]/g, "")
    // Marks are kept, because some languages need them.
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^[-\p{M}]+|-+$/gu, "");
  if (!/[\p{L}\p{N}]/u.test(slug)) return "";
  return [...slug].slice(0, MAX_SLUG).join("").replace(/-+$/, "");
}

/** One line, with at least one letter or digit. */
export const titleInput = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^\P{C}+$/u)
  .refine((title) => slugify(title) !== "");

/** Throws a conflict if another page that isn't in the trash has the slug. */
export async function assertSlugFree(
  tx: Transaction,
  spaceId: string,
  slug: string,
  exceptPageId?: string,
): Promise<void> {
  const [taken] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.spaceId, spaceId),
        eq(pages.slug, slug),
        isNull(pages.trashedAt),
        exceptPageId ? ne(pages.id, exceptPageId) : undefined,
      ),
    );
  if (taken) throw new AppError("conflict");
}

/** Takes a slug for a page, ending any redirect from it. */
export async function takeSlug(tx: Transaction, spaceId: string, slug: string): Promise<void> {
  await tx.delete(pageSlugs).where(and(eq(pageSlugs.spaceId, spaceId), eq(pageSlugs.slug, slug)));
}

/** Makes an old slug redirect to its page. */
export async function keepOldSlug(
  tx: Transaction,
  page: { id: string; organizationId: string; spaceId: string; slug: string },
): Promise<void> {
  await tx
    .insert(pageSlugs)
    .values({
      organizationId: page.organizationId,
      spaceId: page.spaceId,
      slug: page.slug,
      pageId: page.id,
    })
    .onConflictDoUpdate({
      target: [pageSlugs.spaceId, pageSlugs.slug],
      set: { pageId: page.id },
    });
}
