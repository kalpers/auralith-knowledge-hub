import { slugify } from "@/modules/pages/titles";

export type TitleClash = { id: string; title: string };

/**
 * Pages of a moved tree whose titles can't be used in the target space (2.12, D10): their slug is
 * taken there, or another page of the tree ends up with the same one. Each is listed with the
 * title it would have, so the mover can choose a new one.
 */
export function findTitleClashes(
  tree: { id: string; title: string; newTitle?: string }[],
  takenSlugs: ReadonlySet<string>,
): TitleClash[] {
  const wanted = tree.map(({ id, title, newTitle }) => {
    const chosen = newTitle ?? title;
    return { id, title: chosen, slug: slugify(chosen) };
  });
  const counts = new Map<string, number>();
  for (const { slug } of wanted) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  return wanted
    .filter(({ slug }) => slug === "" || takenSlugs.has(slug) || counts.get(slug)! > 1)
    .map(({ id, title }) => ({ id, title }));
}
