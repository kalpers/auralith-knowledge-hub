import Link from "next/link";

import {
  purgeFileAction,
  purgePageAction,
  restoreFileAction,
  restorePageAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadTrashPage, pageId } from "@/http/page-data";
import { formatDay } from "@/components/dates";

export default async function TrashPage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const { spaceId } = await params;
  const { pages: trashed, files, trashDays } = await loadTrashPage(actor, pageId(spaceId));

  return (
    <Page inSpace={await params} title="Trash">
      <Link href={`/spaces/${spaceId}`}>Space</Link>
      <p>Pages and files are deleted for good after {trashDays} days. A page takes its files with it.</p>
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
            <li key={page.id} aria-label={name} className="my-3 rounded-lg border border-line p-4">
              {name}, trashed {formatDay(page.trashedAt)} by {page.trashedBy}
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
      {files.length > 0 && (
        <Section title="Files">
          <ul>
            {files.map((file) => {
              const name = file.name ?? "Restricted file";
              const ids = (
                <>
                  <input type="hidden" name="spaceId" value={spaceId} />
                  <input type="hidden" name="fileId" value={file.id} />
                </>
              );
              return (
                <li key={file.id} aria-label={name} className="my-3 rounded-lg border border-line p-4">
                  {name}
                  {file.pageTitle && ` on ${file.pageTitle}`}, trashed{" "}
                  {formatDay(file.trashedAt)} by {file.trashedBy}
                  <ActionForm action={restoreFileAction} submit="Restore file">
                    {ids}
                    <Field label="New name, if needed" name="name" required={false} maxLength={200} />
                  </ActionForm>
                  <ActionForm action={purgeFileAction} submit="Delete file for good">
                    {ids}
                  </ActionForm>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </Page>
  );
}
