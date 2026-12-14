import { deleteIconPackAction, renameIconPackAction, setIconPackRetiredAction } from "@/app/admin/actions";
import { ActionForm } from "@/components/action-form";
import { formatDay } from "@/components/dates";
import { Field, Section } from "@/components/fields";
import { IconPackUpload } from "@/components/icon-pack-upload";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadDrawingIconsPage } from "@/http/page-data";
import { MAX_PACKS } from "@/modules/drawing-icons/drawing-icons";

/** Organization admins only (drawing-icons.manage, Phase 22 D6). Others get "not found". */
export default async function DrawingIconsPage() {
  const { actor } = await requirePageAccount();
  const packs = await loadDrawingIconsPage(actor);

  return (
    <Page title="Drawing icons">
      <p>
        Icon packs uploaded here can be used in drawings by everyone in the organization, beside the built-in cloud
        service libraries. Upload only icons your organization may use, such as a vendor&apos;s official pack under
        its terms. You are responsible for following them.
      </p>
      <Section title={`Packs (${packs.length} of ${MAX_PACKS})`}>
        {packs.length === 0 && <p>No packs yet.</p>}
        <ul>
          {packs.map((pack) => (
            <li key={pack.id} aria-label={pack.name} className="my-3 rounded-lg border border-line p-4">
              <p className="font-semibold">
                {pack.name}
                {pack.retired && " (retired: hidden from the palette)"}
              </p>
              <p className="text-sm">
                {pack.icons === 1 ? "1 icon" : `${pack.icons.toLocaleString("en")} icons`}, uploaded {formatDay(pack.createdAt)} by{" "}
                {pack.createdBy}.
              </p>
              <p className="text-sm">Source and licence: {pack.sourceNote}</p>
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <ActionForm action={renameIconPackAction} submit="Rename" kind="secondary">
                  <input type="hidden" name="packId" value={pack.id} />
                  <Field label="New name" name="name" defaultValue={pack.name} maxLength={100} />
                </ActionForm>
                <ActionForm action={setIconPackRetiredAction} submit={pack.retired ? "Restore" : "Retire"} kind="secondary">
                  <input type="hidden" name="packId" value={pack.id} />
                  <input type="hidden" name="retired" value={String(!pack.retired)} />
                </ActionForm>
              </div>
              <details className="mt-2">
                <summary className="text-sm">Delete for good</summary>
                <p className="text-sm">
                  Drawings that use its icons will show placeholders, in every page and every earlier version.
                  Retiring keeps them.
                </p>
                <ActionForm action={deleteIconPackAction} submit={`Delete ${pack.name}`} kind="danger">
                  <input type="hidden" name="packId" value={pack.id} />
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      </Section>
      {packs.length < MAX_PACKS && (
        <Section title="Upload a pack">
          <IconPackUpload />
        </Section>
      )}
    </Page>
  );
}
