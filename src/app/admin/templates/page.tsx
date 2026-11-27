import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { TemplateList } from "@/components/template-list";
import { requirePageAccount } from "@/http/current-actor";
import { loadScopeTemplatesPage } from "@/http/page-data";

/** Organization admins only (templates.manage). Others get "not found". */
export default async function OrganizationTemplatesPage() {
  const { actor } = await requirePageAccount();
  const target = { scope: "organization" } as const;
  const { templates, starters } = await loadScopeTemplatesPage(actor, target);
  return (
    <Page title="Organization templates">
      <Link href="/">Home</Link>
      <p>Offered when making a page in any space.</p>
      <TemplateList target={target} templates={templates} starters={starters} />
    </Page>
  );
}
