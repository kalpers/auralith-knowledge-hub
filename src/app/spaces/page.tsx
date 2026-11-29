import { Archive, Folder, Globe, User } from "lucide-react";
import Link from "next/link";

import { Empty } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadSpacesPage } from "@/http/page-data";

export default async function SpacesPage() {
  const { actor, account } = await requirePageAccount();
  const spaces = await loadSpacesPage(actor);

  const sections = new Map<string, typeof spaces>();
  const add = (title: string, space: (typeof spaces)[number]) =>
    sections.set(title, [...(sections.get(title) ?? []), space]);
  for (const space of spaces) {
    if (space.ownerUserId === account.id) add("My space", space);
    else if (space.type === "personal") add("Shared personal spaces", space);
    else if (space.everyone) add("Company-wide", space);
    else add(space.sbuName ?? "", space);
  }

  return (
    <Page title="Spaces" width="wide">
      {sections.size === 0 && <Empty>No spaces you can view yet.</Empty>}
      {[...sections].map(([title, items]) => (
        <section key={title} className="mb-8" aria-labelledby={`spaces-${title}`}>
          <h2 id={`spaces-${title}`} className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">
            {title}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((space) => {
              const Icon = space.type === "personal" ? User : space.everyone ? Globe : Folder;
              return (
                <li key={space.id}>
                  <Link
                    href={`/spaces/${space.id}`}
                    className="flex h-full items-center gap-3 rounded-lg border border-line bg-raised px-4 py-3 hover:border-accent hover:bg-hover"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                      <Icon aria-hidden size={18} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{space.name}</span>
                      {space.status === "archived" && (
                        <span className="flex items-center gap-1 text-xs text-muted">
                          <Archive aria-hidden size={12} /> Archived
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Page>
  );
}
