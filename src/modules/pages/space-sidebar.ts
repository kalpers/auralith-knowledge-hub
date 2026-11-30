import type { Database } from "@/db";
import type { Actor } from "@/modules/permissions/authorize";
import { getSpace } from "@/modules/spaces/spaces";

import { getTree } from "./pages";
import type { TreeNode } from "./tree";

/**
 * The space sidebar beside space and page screens (Phase 16, D7, C2): the space, what the person may
 * do in it, and the same tree as the space home, holding only the pages they may view. A screen that
 * has already loaded that tree for this person passes it in, so it isn't loaded twice (Phase 18 D11).
 */
export async function getSpaceSidebar(database: Database, actor: Actor | null, spaceId: string, tree?: TreeNode[]) {
  const space = await getSpace(database, actor, spaceId);
  return {
    space: {
      id: space.id,
      name: space.name,
      sbuName: space.sbuName,
      archived: space.status === "archived",
      personal: space.ownerUserId !== null,
      permissions: space.permissions,
      mayManage: space.mayManage,
    },
    tree: tree ?? (await getTree(database, actor, spaceId)),
  };
}

export type SpaceSidebar = Awaited<ReturnType<typeof getSpaceSidebar>>;
