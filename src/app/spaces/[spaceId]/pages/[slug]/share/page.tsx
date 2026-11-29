import Link from "next/link";

import { SharePage } from "@/components/share-page";
import { Page } from "@/components/signed-in-page";
import { appUrl } from "@/config/runtime";
import { requirePageAccount } from "@/http/current-actor";
import { loadSharePage, pageId, pageSlug } from "@/http/page-data";

export default async function SharePagePage({
  params,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const share = await loadSharePage(actor, pageId(spaceId), pageSlug(slug));

  return (
    <Page inSpace={await params} title="Share">
      <p>
        <Link href={share.path} className="text-link">
          {share.title}
        </Link>
      </p>
      <p>Sharing sends a link. It doesn&apos;t give anyone access.</p>
      <SharePage
        pageId={share.pageId}
        link={appUrl(share.path)}
        accessPath={share.accessPath}
        restrictionsPath={share.restrictionsPath}
      />
    </Page>
  );
}
