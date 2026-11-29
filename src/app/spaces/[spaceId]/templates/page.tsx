import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { TemplateList } from "@/components/template-list";
import { requirePageAccount } from "@/http/current-actor";
import { loadScopeTemplatesPage, pageId } from "@/http/page-data";

/** The space's admins only (space.manage-templates), while it is active. Others get "not found". */
export default async function SpaceTemplatesPage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const spaceId = pageId((await params).spaceId);
  const target = { scope: "space", spaceId } as const;
  const { templates, starters } = await loadScopeTemplatesPage(actor, target);
  return (
    <Page inSpace={await params} title="Space templates">
      <Link href={`/spaces/${spaceId}`}>Space</Link>
      <p>Offered when making a page in this space.</p>
      <TemplateList target={target} templates={templates} starters={starters} />
    </Page>
  );
}
