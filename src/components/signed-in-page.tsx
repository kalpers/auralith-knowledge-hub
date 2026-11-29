import { cookies } from "next/headers";
import type { ReactNode } from "react";

import { requirePageAccount } from "@/http/current-actor";
import { loadOptionalSpaceSidebar, pageId, type SpaceSidebarData } from "@/http/page-data";
import { loadShell } from "@/http/shell";

import { AppBar } from "./app-bar";
import { SidebarFrame } from "./sidebar-frame";
import { SIDEBAR_COOKIE } from "./sidebar-state";
import { SpaceSidebar } from "./space-sidebar";

/**
 * The screen has checked its own access already. The sidebar uses the same filtered tree as the
 * space home (C2), and is left out for someone who can't view the space.
 */
async function sidebarFor(spaceId: string): Promise<SpaceSidebarData | undefined> {
  const { actor } = await requirePageAccount();
  return loadOptionalSpaceSidebar(actor, pageId(spaceId));
}

function findBySlug(nodes: SpaceSidebarData["tree"], slug: string): string | undefined {
  let wanted = slug;
  try {
    wanted = decodeURIComponent(slug);
  } catch {
    // Kept as given.
  }
  for (const node of nodes) {
    if (node.slug === wanted) return node.id;
    const below = findBySlug(node.children, slug);
    if (below) return below;
  }
  return undefined;
}

const WIDTHS = {
  /** Page text: a readable line length (Phase 16, D8). */
  reading: "max-w-[48rem]",
  normal: "max-w-4xl",
  wide: "max-w-6xl",
};

/**
 * A screen for signed-in people (Phase 16, D7): the top bar, and on space and page screens the space
 * sidebar. Each screen still checks access itself.
 */
export async function Page({
  title,
  children,
  space: given,
  currentPageId: givenPageId,
  inSpace,
  before,
  actions,
  width = "normal",
}: {
  title: string;
  children: ReactNode;
  /** Shows the space sidebar. */
  space?: SpaceSidebarData;
  currentPageId?: string;
  /** Shows the sidebar of this space, loaded here, for screens that belong to a space or page. */
  inSpace?: { spaceId: string; slug?: string };
  /** Above the title, such as breadcrumbs. */
  before?: ReactNode;
  /** Beside the title, such as the page's buttons. */
  actions?: ReactNode;
  width?: keyof typeof WIDTHS;
}) {
  const shell = await loadShell();
  const space = given ?? (inSpace ? await sidebarFor(inSpace.spaceId) : undefined);
  const currentPageId = givenPageId ?? (inSpace?.slug && space ? findBySlug(space.tree, inSpace.slug) : undefined);
  const content = (
    <main id="main" tabIndex={-1} className="px-4 py-6 outline-none sm:px-6 lg:px-10 lg:py-8">
      <div className={`mx-auto ${WIDTHS[width]}`}>
        {before}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="min-w-0 text-2xl leading-tight font-bold tracking-tight break-words sm:text-[1.75rem]">{title}</h1>
          {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {children}
      </div>
    </main>
  );

  return (
    <>
      {shell && <AppBar {...shell} />}
      {space ? (
        <SidebarFrame
          title={space.space.name}
          startCollapsed={(await cookies()).get(SIDEBAR_COOKIE)?.value === "collapsed"}
          sidebar={<SpaceSidebar data={space} currentPageId={currentPageId} />}
        >
          {content}
        </SidebarFrame>
      ) : (
        content
      )}
    </>
  );
}
