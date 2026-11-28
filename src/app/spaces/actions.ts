"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { nameInput } from "@/modules/organization/user-input";
import { GRANTABLE_PERMISSIONS } from "@/modules/permissions/space-permissions";
import { requestSpaceMove } from "@/modules/spaces/space-requests";
import { archiveSpace, reactivateSpace } from "@/modules/spaces/space-status";
import { createSpace, setSpaceAccess, updateSpace } from "@/modules/spaces/spaces";
import { MAX_SPACE_COPY_PAGES, requestSpaceCopy } from "@/workflows/copy-space";

const id = (form: FormData, name: string) => z.uuid().parse(text(form, name));
const version = (form: FormData) => z.coerce.number().int().positive().parse(text(form, "version"));
/** Plain text, with line breaks allowed. */
const description = (form: FormData) =>
  z
    .string()
    .trim()
    .max(1000)
    .regex(/^[\P{C}\r\n\t]*$/u)
    .parse(text(form, "description"));
const changed = {
  conflict: "This name is in use, or the space was changed elsewhere. Reload and try again.",
};

const principal = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), id: z.uuid() }),
  z.object({ type: z.literal("group"), id: z.uuid() }),
  z.object({ type: z.literal("sbu"), id: z.uuid() }),
  z.object({ type: z.literal("everyone") }),
]);

function refresh(): void {
  revalidatePath("/", "layout");
}

export async function createSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await createSpace(getDatabase(), actor, {
      sbuId: id(form, "sbuId"),
      name: nameInput.parse(text(form, "name")),
      description: description(form),
    });
    refresh();
    return { message: "Space created." };
  }, changed);
}

export async function updateSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await updateSpace(getDatabase(), actor, {
      spaceId: id(form, "spaceId"),
      name: form.has("name") ? nameInput.parse(text(form, "name")) : undefined,
      description: description(form),
      expectedVersion: version(form),
    });
    refresh();
    return { message: "Saved." };
  }, changed);
}

export async function archiveSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await archiveSpace(getDatabase(), actor, { spaceId: id(form, "spaceId"), expectedVersion: version(form) });
    refresh();
    return { message: "Archived. The space is read only now." };
  }, { conflict: "The space was changed elsewhere. Reload and try again." });
}

export async function reactivateSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await reactivateSpace(getDatabase(), actor, { spaceId: id(form, "spaceId"), expectedVersion: version(form) });
    refresh();
    return { message: "Reactivated." };
  }, { conflict: "The space was changed elsewhere. Reload and try again." });
}

export async function requestSpaceMoveAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await requestSpaceMove(getDatabase(), actor, {
        spaceId: id(form, "spaceId"),
        toSbuId: id(form, "toSbuId"),
        name: nameInput.parse(text(form, "name")),
      });
      refresh();
      return { message: "Asked. The other SBU's administrators can see it.", path: "/space-requests" };
    },
    {
      conflict: "This space is archived, or a move is already waiting.",
      validation_failed: "Choose another SBU, and a name of up to 100 characters.",
    },
  );
}

export async function requestSpaceCopyAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const { copySpaceId } = await requestSpaceCopy(getDatabase(), actor, {
        spaceId: id(form, "spaceId"),
        toSbuId: id(form, "toSbuId"),
        name: nameInput.parse(text(form, "name")),
        key: z.string().min(16).max(100).parse(text(form, "key")),
      });
      refresh();
      return copySpaceId
        ? { message: "Copied.", path: `/spaces/${copySpaceId}` }
        : { message: "Asked. An administrator of that SBU must accept it.", path: "/space-requests" };
    },
    {
      conflict: "That name is in use in the SBU. Choose another.",
      validation_failed: `Use a name of up to 100 characters. A space of more than ${MAX_SPACE_COPY_PAGES} pages can't be copied.`,
    },
  );
}

export async function setSpaceAccessAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const [type, principalId] = text(form, "principal").split(":");
      await setSpaceAccess(getDatabase(), actor, {
        spaceId: id(form, "spaceId"),
        principal: principal.parse({ type, id: principalId }),
        permissions: z
          .array(z.enum(GRANTABLE_PERMISSIONS))
          .parse(form.getAll("permission")),
        expectedVersion: version(form),
      });
      refresh();
      return { message: "Access saved." };
    },
    {
      ...changed,
      validation_failed:
        "That access isn't allowed here. View is always needed, and other SBUs can have view, view and comment, or view, comment and edit.",
      not_found: "Not found or no access.",
    },
  );
}
