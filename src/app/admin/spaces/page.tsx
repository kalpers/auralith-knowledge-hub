import Link from "next/link";

import { deleteSpaceAction } from "@/app/admin/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadArchivedSpacesPage } from "@/http/page-data";
import { formatDay } from "@/components/dates";

/** Organization admins only (spaces.manage). Others get "not found". Names and counts only (C2). */
export default async function ArchivedSpacesPage() {
  const { actor } = await requirePageAccount();
  const archived = await loadArchivedSpacesPage(actor);

  return (
    <Page title="Archived spaces">
      <p className="my-4">
        Deleting a space removes it and everything in it for good: pages, history, comments and
        files. You don&apos;t see what is in it. Moves between SBUs that wait for you are under{" "}
        <Link href="/space-requests" className="text-link">
          Space moves and copies
        </Link>
        .
      </p>
      <Section title="Archived">
        {archived.length === 0 && <p>No space is archived.</p>}
        <ul>
          {archived.map((space) => (
            <li key={space.id} aria-label={space.name} className="mb-4 rounded-lg border border-line p-4">
              <p className="font-semibold">{space.name}</p>
              <p>
                {space.sbuName ?? "Personal space"}. Pages: {space.pages}, files: {space.files}.
                {space.archivedAt &&
                  ` Archived ${formatDay(space.archivedAt)}${space.archivedBy ? ` by ${space.archivedBy}` : ""}.`}
              </p>
              <ActionForm action={deleteSpaceAction} submit="Delete for good" hideWhenDone>
                <input type="hidden" name="spaceId" value={space.id} />
                <input type="hidden" name="version" value={space.version} />
                <Field label={`Type ${space.name} to confirm`} name="confirmName" maxLength={200} autoComplete="off" />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
    </Page>
  );
}
