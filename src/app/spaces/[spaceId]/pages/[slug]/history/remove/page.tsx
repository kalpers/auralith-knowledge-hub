import Link from "next/link";

import { removeVersionsAction } from "@/app/spaces/[spaceId]/pages/version-actions";
import { ActionForm } from "@/components/action-form";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadRemovalPage, pageId, pageNumber, pageSlug } from "@/http/page-data";
import { REMOVAL_REASON_LABELS } from "@/modules/versions/removal-reasons";

export default async function RemovePage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<{ number?: string | string[]; drafts?: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const { number, drafts } = await searchParams;
  const deleteDiscarded = drafts === "1";
  const result = await loadRemovalPage(
    actor,
    pageId(spaceId),
    pageSlug(slug),
    [number ?? []].flat().slice(0, 100).map(pageNumber),
    deleteDiscarded,
  );
  const history = `${result.path}/history`;
  const query = result.numbers.map((item) => `number=${item}`).join("&");

  return (
    <Page inSpace={await params} title="Remove versions">
      <p>
        <Link href={history} className="text-link">
          History
        </Link>
      </p>
      <p>
        {result.title}: {result.numbers.map((item) => `version ${item}`).join(", ")}. The text, notes
        and contributors are deleted and can&apos;t be brought back. History keeps the number, times
        and publisher, and your name.
      </p>
      <p>
        This does not change the current version, the draft, other versions, copied pages, downloads
        already made or backups. Check those too.
      </p>
      {result.discardedDrafts > 0 && (
        <p>
          The page has {result.discardedDrafts} discarded draft
          {result.discardedDrafts === 1 ? "" : "s"}, kept for 30 days.{" "}
          {deleteDiscarded ? "They will be deleted too." : "They will be kept."}{" "}
          <Link
            href={`${history}/remove?${query}${deleteDiscarded ? "" : "&drafts=1"}`}
            className="text-link"
          >
            {deleteDiscarded ? "Keep discarded drafts" : "Delete discarded drafts too"}
          </Link>
        </p>
      )}
      <ActionForm action={removeVersionsAction} submit="Remove for good">
        <input type="hidden" name="pageId" value={result.pageId} />
        <input type="hidden" name="path" value={history} />
        {deleteDiscarded && <input type="hidden" name="deleteDiscarded" value="on" />}
        {result.numbers.map((item) => (
          <input key={item} type="hidden" name="number" value={item} />
        ))}
        {result.files.length > 0 && (
          <fieldset className="rounded-lg border border-line p-4">
            <legend>Files that only these versions use. Ticked ones are deleted too.</legend>
            {result.files.map((file) => (
              <label key={file.id} className="block break-all">
                <input
                  type="checkbox"
                  name="fileVersionId"
                  value={file.id}
                  defaultChecked={file.suggested}
                />{" "}
                {file.name}, version {file.number}
              </label>
            ))}
          </fieldset>
        )}
        <label className="block">
          Reason
          <select name="reason" required defaultValue="" className="mt-1 block rounded-md border border-control bg-canvas px-3 py-2">
            <option value="" disabled>
              Choose
            </option>
            {Object.entries(REMOVAL_REASON_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-full max-w-md text-sm font-medium">
          Note for space admins (optional). Don&apos;t repeat what is being removed.
          <textarea autoComplete="off" name="note" maxLength={500} className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2" />
        </label>
        <label>
          <input type="checkbox" name="sure" required /> I understand that this can&apos;t be undone.
        </label>
      </ActionForm>
    </Page>
  );
}
