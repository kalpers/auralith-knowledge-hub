/**
 * The pages a space copy takes, parents before children, in tree order (D22). A page whose parent
 * isn't among the visible pages is left out with everything below it, as copying a page tree does.
 */
export function planSpaceCopy<T extends { id: string; parentId: string | null }>(visible: T[]): T[] {
  const plan = visible.filter((page) => page.parentId === null);
  for (let index = 0; index < plan.length; index += 1) {
    plan.push(...visible.filter((page) => page.parentId === plan[index].id));
  }
  return plan;
}
