import Link from "next/link";

import { deleteTemplateAction } from "@/app/templates/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { TemplateEditor } from "@/components/template-editor";
import { requirePageAccount } from "@/http/current-actor";
import { loadTemplatePage, pageId } from "@/http/page-data";
import { targetPath } from "@/http/template-paths";

/** For the people who manage the template's scope. Others get "not found". */
export default async function TemplatePage({ params }: { params: Promise<{ templateId: string }> }) {
  const { actor } = await requirePageAccount();
  const template = await loadTemplatePage(actor, pageId((await params).templateId));
  const listPath = targetPath(template.target);
  return (
    <Page title={template.name}>
      <Link href={listPath}>Templates</Link>
      <TemplateEditor
        key={template.version}
        templateId={template.id}
        name={template.name}
        description={template.description}
        content={template.content}
        version={template.version}
        embedSites={template.embedSites}
        listPath={listPath}
      />
      <Section title="Delete template">
        <p>Pages already made from it don&apos;t change.</p>
        <ActionForm action={deleteTemplateAction} submit="Delete template">
          <input type="hidden" name="templateId" value={template.id} />
          <input type="hidden" name="version" value={template.version} />
        </ActionForm>
      </Section>
    </Page>
  );
}
