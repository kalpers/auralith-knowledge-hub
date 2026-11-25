import Link from "next/link";

import {
  copyPageAction,
  movePageFormAction,
  trashPageAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { flattenTree } from "@/components/tree-options";
import { requirePageAccount } from "@/http/current-actor";
import { loadOrganizePage, pageId, pageSlug } from "@/http/page-data";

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
      <select name={name} className="mt-1 block border p-2">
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
}: {
  params: Promise<{ spaceId: string; slug: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const { page, permissions, parents, tree } = await loadOrganizePage(
    actor,
    pageId(spaceId),
    pageSlug(slug),
  );
  const may = new Set<string>(permissions);
  const top = parents.mayUseTopLevel ? "Top level" : undefined;
  const options = flattenTree(parents.tree);
  const id = <input type="hidden" name="pageId" value={page.id} />;

  return (
    <Page title={`Move, copy or delete: ${page.title}`}>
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
