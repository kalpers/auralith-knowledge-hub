import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { TemplateList } from "@/components/template-list";
import { requirePageAccount } from "@/http/current-actor";
import { loadScopeTemplatesPage, pageId } from "@/http/page-data";

/** The SBU's admins only (sbu.manage-templates). Others get "not found". */
export default async function SbuTemplatesPage({ params }: { params: Promise<{ sbuId: string }> }) {
  const { actor } = await requirePageAccount();
  const sbuId = pageId((await params).sbuId);
  const target = { scope: "sbu", sbuId } as const;
  const { templates, starters } = await loadScopeTemplatesPage(actor, target);
  return (
    <Page title="SBU templates">
      <Link href={`/sbus/${sbuId}`}>SBU</Link>
      <p>Offered when making a page in any of this SBU&apos;s spaces.</p>
      <TemplateList target={target} templates={templates} starters={starters} />
    </Page>
  );
}
