import Link from "next/link";

import { createTemplateAction } from "@/app/templates/actions";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadSaveAsTemplatePage, pageId, pageSlug } from "@/http/page-data";
import { targetValue } from "@/http/template-paths";
import { MAX_TEMPLATE_DESCRIPTION, MAX_TEMPLATE_NAME } from "@/modules/templates/template-rules";

/**
 * Anyone who can view the page. It lists only the places whose templates they manage, and saving
 * checks again (D17).
 */
export default async function SaveAsTemplatePage({
  params,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const { page, targets } = await loadSaveAsTemplatePage(actor, pageId(spaceId), pageSlug(slug));
  const path = `/spaces/${spaceId}/pages/${encodeURIComponent(slug)}`;

  return (
    <Page inSpace={await params} title={`Save "${page.title}" as a template`}>
      <Link href={path}>Page</Link>
      {!page.published ? (
        <p>Publish the page first. A template is made from the published version.</p>
      ) : targets.length === 0 ? (
        <p>You don&apos;t manage templates for this space, its SBU or the organization.</p>
      ) : (
        <>
          <p>
            The template copies the published version. Files, images and comment highlights are left
            out. Changing the page later doesn&apos;t change the template.
          </p>
          <ActionForm action={createTemplateAction} submit="Save as template">
            <input type="hidden" name="pageId" value={page.id} />
            <label className="block w-full max-w-md text-sm font-medium">
              Offered in
              <select name="target" className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2">
                {targets.map(({ target, label }) => (
                  <option key={targetValue(target)} value={targetValue(target)}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <Field label="Template name" name="name" maxLength={MAX_TEMPLATE_NAME} defaultValue={page.title} />
            <Field
              label="Description (optional)"
              name="description"
              maxLength={MAX_TEMPLATE_DESCRIPTION}
              required={false}
            />
          </ActionForm>
        </>
      )}
    </Page>
  );
}
