import Link from "next/link";

import { Section } from "@/components/fields";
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
    <Page title="Spaces">
      <Link href="/">Home</Link>
      {[...sections].map(([title, items]) => (
        <Section key={title} title={title}>
          <ul className="underline">
            {items.map((space) => (
              <li key={space.id}>
                <Link href={`/spaces/${space.id}`}>{space.name}</Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </Page>
  );
}
