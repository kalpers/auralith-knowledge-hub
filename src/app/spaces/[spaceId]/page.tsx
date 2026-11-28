import Link from "next/link";

import { createPageAction } from "@/app/spaces/[spaceId]/pages/actions";
import { setSpaceWatchAction } from "@/app/notifications/actions";
import { setFavoriteAction } from "@/app/search/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { PageTree } from "@/components/page-tree";
import { requirePageAccount } from "@/http/current-actor";
import { TemplateField } from "@/components/template-field";
import { loadSpacePage, loadTemplateChoices, markVisited, pageId } from "@/http/page-data";

export default async function SpacePage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const { space, tree, watch, favorite } = await loadSpacePage(actor, pageId((await params).spaceId));
  await markVisited(actor, { spaceId: space.id });
  const may = new Set<string>(space.permissions);

  return (
    <Page title={space.name}>
      <Link href="/spaces">Spaces</Link>
      {space.sbuName && <p>{space.sbuName}</p>}
      {space.status === "archived" && <p>Archived. This space is read only.</p>}
      <p className="my-4 whitespace-pre-wrap">{space.description}</p>
      <ActionForm
        action={setFavoriteAction}
        submit={favorite ? "Remove space from favorites" : "Add space to favorites"}
      >
        <input type="hidden" name="spaceId" value={space.id} />
        <input type="hidden" name="on" value={favorite ? "" : "on"} />
      </ActionForm>
      <ActionForm
        action={setSpaceWatchAction}
        submit={watch.watching ? "Stop watching this space" : "Watch this space"}
      >
        <input type="hidden" name="spaceId" value={space.id} />
        <input type="hidden" name="watching" value={watch.watching ? "" : "on"} />
      </ActionForm>
      <PageTree nodes={tree} spaceId={space.id} mayMove={may.has("space.edit")} />
      {may.has("space.edit") && (
        <Section title="New page">
          <ActionForm action={createPageAction} submit="Create page">
            <input type="hidden" name="spaceId" value={space.id} />
            <Field label="Page title" name="title" maxLength={200} />
            <TemplateField options={await loadTemplateChoices(actor, space.id)} />
          </ActionForm>
        </Section>
      )}
      <p className="mt-4 flex gap-3 underline">
        {(may.has("space.remove-access") || space.mayManage) && (
          <Link href={`/spaces/${space.id}/settings`}>Settings and access</Link>
        )}
        {may.has("space.export") && <Link href={`/spaces/${space.id}/copy`}>Copy this space</Link>}
        {may.has("space.edit") && <Link href={`/spaces/${space.id}/import`}>Import Markdown</Link>}
        {may.has("space.manage-templates") && (
          <Link href={`/spaces/${space.id}/templates`}>Templates</Link>
        )}
        {may.has("space.administer") && (
          <>
            <Link href={`/spaces/${space.id}/requests`}>Access requests and restricted pages</Link>
            <Link href={`/spaces/${space.id}/trash`}>Trash</Link>
          </>
        )}
      </p>
    </Page>
  );
}
