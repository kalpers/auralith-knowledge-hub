import Link from "next/link";

import { requestSpaceCopyAction } from "@/app/spaces/actions";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadSpaceCopyPage, pageId } from "@/http/page-data";

/** For people who can export the space (D21). Others get "not found". */
export default async function SpaceCopyPage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const { space, sbus } = await loadSpaceCopyPage(actor, pageId((await params).spaceId));

  return (
    <Page inSpace={await params} title={`Copy ${space.name}`}>
      <Link href={`/spaces/${space.id}`}>{space.name}</Link>
      <p className="my-4">
        The copy is a new space in the SBU you choose, holding the pages you can view now, with
        their files, labels and view restrictions, and this space&apos;s templates. Published pages
        are published there, as you. History and comments stay here. An administrator of that SBU
        must accept it, and sets who has access.
      </p>
      <ActionForm action={requestSpaceCopyAction} submit="Copy this space">
        <input type="hidden" name="spaceId" value={space.id} />
        <label className="block">
          SBU
          <select name="toSbuId" className="mt-1 block rounded-md border border-control bg-canvas px-3 py-2">
            {sbus.map((sbu) => (
              <option key={sbu.id} value={sbu.id}>
                {sbu.name}
              </option>
            ))}
          </select>
        </label>
        <Field label="Name of the copy" name="name" defaultValue={`Copy of ${space.name}`.slice(0, 100)} maxLength={100} />
      </ActionForm>
    </Page>
  );
}
