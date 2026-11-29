import type { Database } from "@/db";
import type { Actor } from "@/modules/permissions/authorize";
import { getSpace } from "@/modules/spaces/spaces";

import { getTree } from "./pages";

/**
 * The space sidebar beside space and page screens (Phase 16, D7, C2): the space, what the person may
 * do in it, and the same tree as the space home, holding only the pages they may view.
 */
export async function getSpaceSidebar(database: Database, actor: Actor | null, spaceId: string) {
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
    tree: await getTree(database, actor, spaceId),
  };
}

export type SpaceSidebar = Awaited<ReturnType<typeof getSpaceSidebar>>;
