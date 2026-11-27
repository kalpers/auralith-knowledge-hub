"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { targetPath } from "@/http/template-paths";
import { parseContentText } from "@/modules/pages/content";
import type { TemplateTarget } from "@/modules/permissions/template-access";
import { isStarterKey, STARTER_KEYS } from "@/modules/templates/starter-keys";
import {
  MAX_TEMPLATE_DESCRIPTION,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATES,
  templateDescriptionInput,
  templateNameInput,
} from "@/modules/templates/template-rules";
import {
  createTemplate,
  deleteTemplate,
  setStarterHidden,
  updateTemplate,
  type TemplateSource,
} from "@/modules/templates/templates";

const refresh = () => revalidatePath("/", "layout");
const version = z.coerce.number().int().positive();

const refusals = {
  validation_failed: `A name is 1 to ${MAX_TEMPLATE_NAME} characters and not used by another template here, a description up to ${MAX_TEMPLATE_DESCRIPTION}, and each place holds up to ${MAX_TEMPLATES} templates. Templates can't hold files or images.`,
  conflict: "Someone else saved this template since you opened it. Reload to see their changes.",
};

/** "organization", "sbu:<id>" or "space:<id>". */
function targetInput(value: string): TemplateTarget {
  if (value === "organization") return { scope: "organization" };
  const [scope, id] = value.split(":", 2);
  const parsed = z.uuid().parse(id);
  if (scope === "sbu") return { scope: "sbu", sbuId: parsed };
  if (scope === "space") return { scope: "space", spaceId: parsed };
  throw new z.ZodError([]);
}

function sourceInput(form: FormData): TemplateSource {
  const pageId = text(form, "pageId");
  if (pageId) return { from: "page", pageId: z.uuid().parse(pageId) };
  const starter = text(form, "starter");
  if (starter) {
    if (!isStarterKey(starter)) throw new z.ZodError([]);
    return { from: "starter", key: starter };
  }
  return { from: "blank" };
}

export async function createTemplateAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const { id, leftOut } = await createTemplate(getDatabase(), actor, {
      target: targetInput(text(form, "target")),
      name: templateNameInput.parse(text(form, "name")),
      description: templateDescriptionInput.parse(text(form, "description")),
      source: sourceInput(form),
    });
    refresh();
    return {
      message:
        leftOut === 0
          ? "Template created."
          : `Template created. ${leftOut === 1 ? "1 file or image was" : `${leftOut} files or images were`} left out, as templates can't hold files.`,
      path: `/templates/${id}`,
    };
  }, refusals);
}

const updateInput = z.object({
  templateId: z.uuid(),
  version: z.int().positive(),
  name: z.string(),
  description: z.string(),
  content: z.string().max(2 * 1024 * 1024),
});

/** From the template's editor. */
export async function updateTemplateAction(input: unknown) {
  return runAction(async (actor) => {
    const parsed = updateInput.parse(input);
    const saved = await updateTemplate(getDatabase(), actor, {
      templateId: parsed.templateId,
      version: parsed.version,
      name: templateNameInput.parse(parsed.name),
      description: templateDescriptionInput.parse(parsed.description),
      content: parseContentText(parsed.content),
    });
    refresh();
    return { message: "Template saved.", version: saved.version };
  }, refusals);
}

export async function deleteTemplateAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const target = await deleteTemplate(getDatabase(), actor, {
      templateId: z.uuid().parse(text(form, "templateId")),
      version: version.parse(text(form, "version")),
    });
    refresh();
    return { message: "Template deleted. Pages made from it don't change.", path: targetPath(target) };
  }, refusals);
}

export async function setStarterHiddenAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const hidden = text(form, "hidden") === "on";
    await setStarterHidden(getDatabase(), actor, {
      key: z.enum(STARTER_KEYS).parse(text(form, "starter")),
      hidden,
    });
    refresh();
    return { message: hidden ? "No longer offered." : "Offered again." };
  });
}
