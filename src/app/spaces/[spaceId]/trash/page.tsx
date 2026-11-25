import Link from "next/link";

import { purgePageAction, restorePageAction } from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Page } from "@/components/fields";
import { requirePageAccount } from "@/http/current-actor";
import { loadTrashPage, pageId } from "@/http/page-data";

export default async function TrashPage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const { spaceId } = await params;
  const trashed = await loadTrashPage(actor, pageId(spaceId));

  return (
    <Page title="Trash">
      <Link href={`/spaces/${spaceId}`}>Space</Link>
      <p>Pages are deleted for good after 90 days.</p>
      <ul>
        {trashed.map((page) => {
          const name = page.title ?? "Restricted page";
          const ids = (
            <>
              <input type="hidden" name="spaceId" value={spaceId} />
              <input type="hidden" name="pageId" value={page.id} />
            </>
          );
          return (
            <li key={page.id} aria-label={name} className="my-3 border p-2">
              {name}, trashed {page.trashedAt?.toISOString().slice(0, 10)} by {page.trashedBy}
              <ActionForm action={restorePageAction} submit="Restore">
                {ids}
                <Field label="New title, if needed" name="title" required={false} maxLength={200} />
              </ActionForm>
              <ActionForm action={purgePageAction} submit="Delete for good">
                {ids}
              </ActionForm>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}
