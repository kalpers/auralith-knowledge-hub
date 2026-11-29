import Link from "next/link";

import { createTemplateAction, setStarterHiddenAction } from "@/app/templates/actions";
import { targetValue } from "@/http/template-paths";
import type { TemplateTarget } from "@/modules/permissions/template-access";
import type { StarterKey } from "@/modules/templates/starter-keys";
import { MAX_TEMPLATE_DESCRIPTION, MAX_TEMPLATE_NAME } from "@/modules/templates/template-rules";

import { ActionForm } from "./action-form";
import { Field, Section } from "./fields";
import { formatDay } from "@/components/dates";

type Listed = { id: string; name: string; description: string; updatedAt: Date; updatedBy: string };
type Starter = { key: StarterKey; name: string; description: string; hidden: boolean };

/** A scope's templates, for the people who manage them (11.1). */
export function TemplateList({
  target,
  templates,
  starters,
}: {
  target: TemplateTarget;
  templates: Listed[];
  starters: Starter[];
}) {
  const value = targetValue(target);
  return (
    <>
      <p>Changing or deleting a template never changes pages already made from it.</p>
      <Section title="Templates">
        {templates.length === 0 ? (
          <p>No templates yet.</p>
        ) : (
          <ul>
            {templates.map((template) => (
              <li key={template.id} className="my-2">
                <Link href={`/templates/${template.id}`} className="text-link">
                  {template.name}
                </Link>
                {template.description && <span>: {template.description}</span>}
                <span>
                  {" "}
                  (changed {formatDay(template.updatedAt)} by {template.updatedBy})
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="New template">
        <ActionForm action={createTemplateAction} submit="Create template">
          <input type="hidden" name="target" value={value} />
          <Field label="Template name" name="name" maxLength={MAX_TEMPLATE_NAME} />
          <Field
            label="Description (optional)"
            name="description"
            maxLength={MAX_TEMPLATE_DESCRIPTION}
            required={false}
          />
          <label className="block w-full max-w-md text-sm font-medium">
            Start from
            <select name="starter" defaultValue="" className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2">
              <option value="">A blank page</option>
              {starters.map((starter) => (
                <option key={starter.key} value={starter.key}>
                  {`A copy of the starter "${starter.name}"`}
                </option>
              ))}
            </select>
          </label>
        </ActionForm>
        <p>To start from a page, open the page and choose Save as template.</p>
      </Section>
      {target.scope === "organization" && (
        <Section title="Starter templates">
          <p>Offered in every space unless hidden here. Copy one above to change it.</p>
          <ul>
            {starters.map((starter) => (
              <li key={starter.key} aria-label={starter.name} className="my-2">
                {starter.name}: {starter.description} {starter.hidden && "(hidden)"}
                <ActionForm
                  action={setStarterHiddenAction}
                  submit={starter.hidden ? `Offer ${starter.name}` : `Hide ${starter.name}`}
                >
                  <input type="hidden" name="starter" value={starter.key} />
                  <input type="hidden" name="hidden" value={starter.hidden ? "" : "on"} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
