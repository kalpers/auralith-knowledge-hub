"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { addLabels, removeLabel, suggestLabels } from "@/modules/search/labels";
import { setSearchLanguage } from "@/modules/search/language";
import { MAX_FAVORITES, setFavorite } from "@/modules/search/personal-lists";
import { findAuthors, quickFind } from "@/modules/search/search";
import { MAX_LABEL, MAX_LABELS_PER_PAGE, SEARCH_LANGUAGES, splitLabels } from "@/modules/search/search-rules";

// Nothing typed here is logged (D21).

const id = (form: FormData, name: string) => z.uuid().parse(text(form, name));
const refresh = () => revalidatePath("/", "layout");
const typed = z.string().max(200);

export async function quickFindAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    quick: await quickFind(getDatabase(), actor, typed.parse(input)),
  }), {}, { person: "search" });
}

export async function findAuthorsAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    people: await findAuthors(getDatabase(), actor, typed.parse(input)),
  }));
}

export async function suggestLabelsAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    labels: await suggestLabels(getDatabase(), actor, typed.parse(input)),
  }));
}

const badLabels = `Labels are up to ${MAX_LABEL} letters, digits, "-" or "_", without spaces, and a page has up to ${MAX_LABELS_PER_PAGE}.`;

export async function addLabelsAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const labels = await addLabels(getDatabase(), actor, {
        pageId: id(form, "pageId"),
        names: splitLabels(text(form, "labels").slice(0, 2000)),
      });
      refresh();
      return { message: "Labels saved.", labels };
    },
    { validation_failed: badLabels },
  );
}

export async function removeLabelAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const labels = await removeLabel(getDatabase(), actor, { pageId: id(form, "pageId"), name: text(form, "label") });
    refresh();
    return { message: "Label removed.", labels };
  });
}

export async function setFavoriteAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const on = text(form, "on") === "on";
      const target = text(form, "pageId") ? { pageId: id(form, "pageId") } : { spaceId: id(form, "spaceId") };
      await setFavorite(getDatabase(), actor, { ...target, on });
      refresh();
      return { message: on ? "Added to your favorites." : "Removed from your favorites." };
    },
    { validation_failed: `You have ${MAX_FAVORITES} favorites already. Remove some first.` },
  );
}

export async function setSearchLanguageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await setSearchLanguage(getDatabase(), actor, z.enum(SEARCH_LANGUAGES).parse(text(form, "language")));
    refresh();
    return { message: "Saved. Search now uses this language." };
  });
}
