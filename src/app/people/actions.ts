"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { removeProfileItem } from "@/modules/organization/profiles";

export async function removeProfileItemAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const item = z.enum(["title", "photo"]).parse(text(form, "item"));
    await removeProfileItem(getDatabase(), actor, { userId: z.uuid().parse(text(form, "userId")), item });
    revalidatePath("/", "layout");
    return { message: item === "title" ? "Title removed." : "Photo removed." };
  });
}
