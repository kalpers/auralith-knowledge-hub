import Link from "next/link";

import { recoverDraftAction } from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { PageContent } from "@/components/page-content";
import { requirePageAccount } from "@/http/current-actor";
import { loadDraftsPage, pageId, pageSlug, pageText } from "@/http/page-data";
import { formatDay } from "@/components/dates";

export default async function DraftsPage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<{ show?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const show = pageText((await searchParams).show);
  const result = await loadDraftsPage(actor, pageId(spaceId), pageSlug(slug), show);
  const { shown } = result;

  return (
    <Page inSpace={await params} title="Discarded drafts">
      <Link href={result.path}>Page</Link>
      <p>Discarded drafts are deleted for good after 30 days.</p>
      <ul>
        {result.drafts.map((draft) => (
          <li key={draft.id} aria-label={draft.title} className="my-3 rounded-lg border border-line p-4">
            {draft.title}, discarded {formatDay(draft.discardedAt)} by{" "}
            {draft.discardedBy}. Edited by {draft.editors.join(", ")}.{" "}
            <Link href={`${result.path}/drafts?show=${draft.id}`} className="text-link">
              Preview
            </Link>
            <ActionForm action={recoverDraftAction} submit="Recover">
              <input type="hidden" name="pageId" value={result.pageId} />
              <input type="hidden" name="discardedId" value={draft.id} />
            </ActionForm>
          </li>
        ))}
      </ul>
      {shown && (
        <Section title={`Preview: ${shown.title}`}>
          {shown.content ? (
            <PageContent
              content={shown.content}
              links={shown.links}
              people={shown.people}
              embeds={shown.embeds} files={shown.files} icons={shown.icons}
            />
          ) : (
            <p>This draft can&apos;t be shown.</p>
          )}
        </Section>
      )}
    </Page>
  );
}
