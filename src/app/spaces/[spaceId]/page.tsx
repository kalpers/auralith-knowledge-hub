import Link from "next/link";

import { Page } from "@/components/fields";
import { requirePageAccount } from "@/http/current-actor";
import { loadSpacePage, pageId } from "@/http/page-data";

export default async function SpacePage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const space = await loadSpacePage(actor, pageId((await params).spaceId));

  return (
    <Page title={space.name}>
      <Link href="/spaces">Spaces</Link>
      {space.sbuName && <p>{space.sbuName}</p>}
      {space.status === "archived" && <p>Archived. This space is read only.</p>}
      <p className="my-4 whitespace-pre-wrap">{space.description}</p>
      {space.permissions.includes("space.remove-access") && (
        <Link href={`/spaces/${space.id}/settings`} className="underline">
          Settings and access
        </Link>
      )}
    </Page>
  );
}
