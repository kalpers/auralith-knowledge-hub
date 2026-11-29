import { Bell, Star } from "lucide-react";

import { createPageAction } from "@/app/spaces/[spaceId]/pages/actions";
import { setSpaceWatchAction } from "@/app/notifications/actions";
import { setFavoriteAction } from "@/app/search/actions";
import { ActionForm } from "@/components/action-form";
import { Empty, Field, Notice, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { TemplateField } from "@/components/template-field";
import { loadSpacePage, loadTemplateChoices, markVisited, pageId } from "@/http/page-data";

export default async function SpacePage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const { space, tree, watch, favorite } = await loadSpacePage(actor, pageId((await params).spaceId));
  await markVisited(actor, { spaceId: space.id });
  const may = new Set<string>(space.permissions);
  const sidebar = {
    space: {
      id: space.id,
      name: space.name,
      sbuName: space.sbuName,
      archived: space.status === "archived",
      personal: space.ownerUserId !== null,
      permissions: space.permissions,
      mayManage: space.mayManage,
    },
    tree,
  };

  return (
    <Page
      title={space.name}
      space={sidebar}
      actions={
        <>
          <ActionForm
            action={setSpaceWatchAction}
            submit={watch.watching ? "Stop watching this space" : "Watch this space"}
            inline
            kind="secondary"
            icon={<Bell aria-hidden size={16} className={watch.watching ? "fill-accent text-accent" : ""} />}
          >
            <input type="hidden" name="spaceId" value={space.id} />
            <input type="hidden" name="watching" value={watch.watching ? "" : "on"} />
          </ActionForm>
          <ActionForm
            action={setFavoriteAction}
            submit={favorite ? "Remove space from favorites" : "Add space to favorites"}
            inline
            iconOnly
            kind="secondary"
            icon={<Star aria-hidden size={16} className={favorite ? "fill-warning text-warning" : ""} />}
          >
            <input type="hidden" name="spaceId" value={space.id} />
            <input type="hidden" name="on" value={favorite ? "" : "on"} />
          </ActionForm>
        </>
      }
    >
      <p className="-mt-4 mb-4 text-sm text-muted">{space.sbuName ?? "Personal space"}</p>
      {space.status === "archived" && <Notice kind="warning">Archived. This space is read only.</Notice>}
      {space.description ? (
        <p className="max-w-[48rem] text-base leading-relaxed whitespace-pre-wrap">{space.description}</p>
      ) : (
        <p className="text-muted">No description.</p>
      )}
      {tree.length === 0 && (
        <div className="mt-8">
          <Empty>This space has no pages{may.has("space.edit") ? " yet. Create the first one below." : " you can view."}</Empty>
        </div>
      )}
      {may.has("space.edit") && (
        <Section title="New page">
          <ActionForm action={createPageAction} submit="Create page" kind="primary">
            <input type="hidden" name="spaceId" value={space.id} />
            <Field label="Page title" name="title" maxLength={200} />
            <TemplateField options={await loadTemplateChoices(actor, space.id)} />
          </ActionForm>
        </Section>
      )}
    </Page>
  );
}
