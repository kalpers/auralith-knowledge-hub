import { Page } from "@/components/signed-in-page";
import { PageEditor } from "@/components/page-editor";
import { liveEditingUrl } from "@/config/runtime";
import { requirePageAccount } from "@/http/current-actor";
import { loadEditPage, markVisited, pageId, pageSlug } from "@/http/page-data";

export default async function EditPage({
  params,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const draft = await loadEditPage(actor, pageId(spaceId), pageSlug(slug));
  await markVisited(actor, { pageId: draft.pageId });

  return (
    <Page title="Edit page">
      <PageEditor
        pageId={draft.pageId}
        spaceId={spaceId}
        path={draft.path}
        title={draft.title}
        published={draft.published}
        url={liveEditingUrl()}
        documentName={draft.documentName}
        tree={draft.tree}
        embedSites={draft.embedSites}
        maxFileMegabytes={draft.maxFileMegabytes}
      />
    </Page>
  );
}
