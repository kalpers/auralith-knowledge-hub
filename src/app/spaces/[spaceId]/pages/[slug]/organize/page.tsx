import Link from "next/link";

import {
  copyPageAction,
  movePageFormAction,
  movePageToSpaceAction,
  trashPageAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { flattenTree } from "@/components/tree-options";
import { requirePageAccount } from "@/http/current-actor";
import { loadOrganizePage, optionalId, pageId, pageSlug } from "@/http/page-data";

function Choice({
  label,
  name,
  empty,
  options,
}: {
  label: string;
  name: string;
  empty?: string;
  options: { id: string; label: string }[];
}) {
  return (
    <label className="block">
      {label}
      <select name={name} className="mt-1 block rounded-md border border-control bg-canvas px-3 py-2">
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export default async function OrganizePage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<{ to?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const { page, permissions, parents, tree, spaces, target } = await loadOrganizePage(
    actor,
    pageId(spaceId),
    pageSlug(slug),
    optionalId((await searchParams).to),
  );
  const may = new Set<string>(permissions);
  const top = parents.mayUseTopLevel ? "Top level" : undefined;
  const options = flattenTree(parents.tree);
  const id = <input type="hidden" name="pageId" value={page.id} />;

  return (
    <Page inSpace={await params} title={`Move, copy or delete: ${page.title}`}>
      <Link href={`/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`}>
        {page.title}
      </Link>
      {may.has("page.edit") && (
        <Section title="Move">
          <ActionForm action={movePageFormAction} submit="Move page">
            {id}
            <Choice
              label="New parent"
              name="parentId"
              empty={top}
              options={options.filter((option) => option.id !== page.id)}
            />
            <Choice
              label="Place before"
              name="beforePageId"
              empty="Last"
              options={flattenTree(tree).filter((option) => option.id !== page.id)}
            />
            <label>
              <input type="checkbox" name="confirmed" /> Move it even if more people may see it
            </label>
          </ActionForm>
        </Section>
      )}
      {(top || options.length > 0) && (
        <Section title="Copy">
          <p>The copy isn&apos;t published, and keeps this page&apos;s view restrictions.</p>
          <ActionForm action={copyPageAction} submit="Copy page">
            {id}
            <Choice label="Parent of the copy" name="parentId" empty={top} options={options} />
            <label>
              <input type="checkbox" name="withChildren" /> Also copy the pages below it
            </label>
          </ActionForm>
        </Section>
      )}
      {spaces.length > 0 && (
        <Section title="Move or copy to another space">
          <form autoComplete="off" method="get" className="flex flex-col items-start gap-3">
            <Choice
              label="Space"
              name="to"
              options={spaces.map((space) => ({
                id: space.id,
                label: space.sbuName ? `${space.name} (${space.sbuName})` : space.name,
              }))}
            />
            <button className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50">Choose space</button>
          </form>
          {target && (
            <>
              <h3 className="mt-4 font-semibold">To {target.name}</h3>
              {target.move?.blocked && (
                <p role="alert">Some pages below this one can&apos;t be moved by you.</p>
              )}
              {target.move && !target.move.blocked && (
                <ActionForm action={movePageToSpaceAction} submit="Move to this space">
                  {id}
                  <input type="hidden" name="spaceId" value={target.id} />
                  <p>
                    {target.move.pages === 1
                      ? "This page moves."
                      : target.move.pages === 2
                        ? "This page and the page below it move."
                        : `This page and the ${target.move.pages - 1} pages below it move.`}{" "}
                    Their restrictions stay, and this space&apos;s administrators can change them.
                    Anyone with access to that space may then see them.
                  </p>
                  <Choice
                    label="New parent"
                    name="parentId"
                    empty={target.parents.mayUseTopLevel ? "Top level" : undefined}
                    options={flattenTree(target.parents.tree)}
                  />
                  {target.move.clashes.map((clash) => (
                    <Field
                      key={clash.id}
                      label={`New title for ${clash.title}, which is used there`}
                      name={`title:${clash.id}`}
                      maxLength={200}
                    />
                  ))}
                </ActionForm>
              )}
              <ActionForm action={copyPageAction} submit="Copy to this space">
                {id}
                <input type="hidden" name="spaceId" value={target.id} />
                <p>The copy isn&apos;t published, and keeps this page&apos;s view restrictions.</p>
                <Choice
                  label="Parent of the copy"
                  name="parentId"
                  empty={target.parents.mayUseTopLevel ? "Top level" : undefined}
                  options={flattenTree(target.parents.tree)}
                />
                <label>
                  <input type="checkbox" name="withChildren" /> Also copy the pages below it
                </label>
              </ActionForm>
            </>
          )}
        </Section>
      )}
      {may.has("page.delete") && (
        <Section title="Delete">
          <p>Only this page goes to the trash. Pages below it move up a level.</p>
          <ActionForm action={trashPageAction} submit="Move to trash" hideWhenDone>
            {id}
            <input type="hidden" name="spaceId" value={page.spaceId} />
            <input type="hidden" name="version" value={page.version} />
          </ActionForm>
        </Section>
      )}
    </Page>
  );
}
