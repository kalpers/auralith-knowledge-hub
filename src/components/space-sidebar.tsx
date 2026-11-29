import { Archive, Copy, FileInput, House, Inbox, LayoutTemplate, Settings, Trash2, User, Users } from "lucide-react";
import Link from "next/link";

import type { SpaceSidebarData } from "@/http/page-data";

import { PageTree } from "./page-tree";

const linkClass = "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-fg hover:bg-hover";

/**
 * The space sidebar (Phase 16, D7): the space, its home, the pages the person can view (C2), and the
 * space's own screens, each shown only with the permission its screen checks.
 */
export function SpaceSidebar({ data, currentPageId }: { data: SpaceSidebarData; currentPageId?: string }) {
  const { space, tree } = data;
  const may = new Set<string>(space.permissions);
  const links = [
    (may.has("space.remove-access") || space.mayManage) && { href: "settings", label: "Settings and access", Icon: Settings },
    may.has("space.manage-templates") && { href: "templates", label: "Templates", Icon: LayoutTemplate },
    may.has("space.edit") && { href: "import", label: "Import Markdown", Icon: FileInput },
    may.has("space.export") && { href: "copy", label: "Copy this space", Icon: Copy },
    may.has("space.administer") && { href: "requests", label: "Access requests and restricted pages", Icon: Inbox },
    may.has("space.administer") && { href: "trash", label: "Trash", Icon: Trash2 },
  ].filter((link) => link !== false);

  return (
    <div className="flex flex-1 flex-col gap-4 px-3 pb-6">
      <div className="px-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
          {space.personal ? <User aria-hidden size={13} /> : <Users aria-hidden size={13} />}
          {space.personal ? "Personal space" : space.sbuName}
        </p>
        <Link href={`/spaces/${space.id}`} className="mt-0.5 block text-base leading-snug font-semibold hover:underline">
          {space.name}
        </Link>
        {space.archived && (
          <p className="mt-1 inline-flex items-center gap-1 rounded bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning">
            <Archive aria-hidden size={12} /> Archived, read only
          </p>
        )}
      </div>
      <nav aria-label="Space home">
        <Link
          href={`/spaces/${space.id}`}
          aria-current={currentPageId ? undefined : "page"}
          className={`${linkClass} ${currentPageId ? "" : "bg-accent-soft font-semibold text-accent"}`}
        >
          <House aria-hidden size={16} /> Space home
        </Link>
      </nav>
      <div>
        <p className="px-2 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">Pages</p>
        <PageTree nodes={tree} spaceId={space.id} mayMove={may.has("space.edit")} currentPageId={currentPageId} />
      </div>
      {links.length > 0 && (
        <nav aria-label="Space tools" className="mt-auto border-t border-line pt-3">
          {links.map(({ href, label, Icon }) => (
            <Link key={href} href={`/spaces/${space.id}/${href}`} className={linkClass}>
              <Icon aria-hidden size={16} className="text-muted" /> {label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
