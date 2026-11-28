"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { nameInput } from "@/modules/organization/user-input";
import {
  approveSpaceMove,
  cancelSpaceRequest,
  declineSpaceRequest,
} from "@/modules/spaces/space-requests";
import { acceptSpaceCopy, MAX_SPACE_COPY_PAGES } from "@/workflows/copy-space";
import { carryOutSpaceMove } from "@/workflows/move-space";

const id = (form: FormData) => z.uuid().parse(text(form, "requestId"));
const optionalName = (form: FormData) => {
  const name = text(form, "name").trim();
  return name ? nameInput.parse(name) : undefined;
};
const moved = { conflict: "This request was changed elsewhere, or the name is in use in the SBU. Reload and try again." };

function refresh(): void {
  revalidatePath("/", "layout");
}

export async function approveSpaceMoveAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await approveSpaceMove(getDatabase(), actor, { requestId: id(form), name: optionalName(form) });
    refresh();
    return { message: "Approved. An organization administrator can now move it." };
  }, moved);
}

export async function carryOutSpaceMoveAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await carryOutSpaceMove(getDatabase(), actor, { requestId: id(form), name: optionalName(form) });
    refresh();
    return { message: "Moved." };
  }, moved);
}

/** Goes to the new space at once: refreshing the list removes the form that would have. */
export async function acceptSpaceCopyAction(_previous: ActionState, form: FormData) {
  const state = await runAction(
    async (actor) => {
      const { copySpaceId } = await acceptSpaceCopy(getDatabase(), actor, {
        requestId: id(form),
        name: optionalName(form),
        key: z.string().min(16).max(100).parse(text(form, "key")),
      });
      refresh();
      return { message: "Copied.", path: `/spaces/${copySpaceId}` };
    },
    {
      conflict:
        "Not copied. The name is in use in the SBU, the request was changed, or the person who asked can no longer export the space.",
      validation_failed: `Not copied. Use a name of up to 100 characters. A space of more than ${MAX_SPACE_COPY_PAGES} pages can't be copied.`,
    },
  );
  if (state.status === "done" && state.path) redirect(state.path);
  return state;
}

export async function declineSpaceRequestAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await declineSpaceRequest(getDatabase(), actor, id(form));
    refresh();
    return { message: "Declined." };
  }, moved);
}

export async function cancelSpaceRequestAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await cancelSpaceRequest(getDatabase(), actor, id(form));
    refresh();
    return { message: "Cancelled." };
  }, moved);
}
