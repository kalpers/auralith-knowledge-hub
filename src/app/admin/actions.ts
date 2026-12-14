"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { isEmailEnabled } from "@/config/runtime";
import { getDatabase, type Database } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { deleteIconPack, renameIconPack, setIconPackRetired } from "@/modules/drawing-icons/drawing-icons";
import { addEmbedSite, removeEmbedSite } from "@/modules/organization/embed-sites";
import { sendTestEmail, updateSettings } from "@/modules/organization/settings";
import { emailInput, nameInput } from "@/modules/organization/user-input";
import {
  addAdmin,
  anonymizeUser,
  createResetLink,
  deactivateUser,
  inviteUser,
  reactivateUser,
  removeAdmin,
  removeUserTwoStep,
  renewInvitation,
  unlockUser,
  updateUser,
} from "@/modules/organization/users";
import { TRASH_DAYS } from "@/modules/organization/retention";
import type { Actor } from "@/modules/permissions/authorize";
import { deleteSpace } from "@/modules/spaces/space-admin";

const version = z.coerce.number().int().positive();
const delivery = z.enum(["email", "shown"]);

const userId = (form: FormData) => z.uuid().parse(text(form, "userId"));
const linkMessage = (link?: string) => (link ? "Link created." : "The email will be sent shortly.");

function refresh(): void {
  revalidatePath("/admin", "layout");
}

export async function inviteUserAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const { link } = await inviteUser(getDatabase(), actor, {
        email: emailInput.parse(text(form, "email")),
        name: nameInput.parse(text(form, "name")),
        delivery: delivery.parse(text(form, "delivery")),
        emailEnabled: isEmailEnabled(),
      });
      refresh();
      return { message: `Invited. ${linkMessage(link)}`, link };
    },
    { conflict: "This address already has an account, or email is off." },
  );
}

export async function renewInvitationAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const { link } = await renewInvitation(getDatabase(), actor, {
      userId: userId(form),
      delivery: delivery.parse(text(form, "delivery")),
      emailEnabled: isEmailEnabled(),
    });
    return { message: linkMessage(link), link };
  });
}

export async function createResetLinkAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const { link } = await createResetLink(getDatabase(), actor, {
      userId: userId(form),
      delivery: delivery.parse(text(form, "delivery")),
      emailEnabled: isEmailEnabled(),
    });
    return { message: linkMessage(link), link };
  });
}

export async function updateUserAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await updateUser(getDatabase(), actor, {
        userId: userId(form),
        expectedVersion: version.parse(text(form, "version")),
        name: nameInput.parse(text(form, "name")),
        email: emailInput.parse(text(form, "email")),
        emailEnabled: isEmailEnabled(),
      });
      refresh();
      return { message: "Saved." };
    },
    { conflict: "The address is in use, or this user was changed elsewhere. Reload and try again." },
  );
}

function userAction(
  form: FormData,
  message: string,
  command: (database: Database, actor: Actor | null, id: string) => Promise<void>,
): Promise<ActionState> {
  return runAction(
    async (actor) => {
      await command(getDatabase(), actor, userId(form));
      refresh();
      return { message };
    },
    { conflict: "This can't be done now. There must always be an active administrator." },
  );
}

export async function unlockUserAction(_previous: ActionState, form: FormData) {
  return userAction(form, "Unlocked.", unlockUser);
}

export async function removeUserTwoStepAction(_previous: ActionState, form: FormData) {
  return userAction(form, "Two-step sign-in removed.", (database, actor, id) =>
    removeUserTwoStep(database, actor, { userId: id, emailEnabled: isEmailEnabled() }),
  );
}

export async function deactivateUserAction(_previous: ActionState, form: FormData) {
  return userAction(form, "Deactivated.", deactivateUser);
}

export async function reactivateUserAction(_previous: ActionState, form: FormData) {
  return userAction(form, "Reactivated.", reactivateUser);
}

export async function anonymizeUserAction(_previous: ActionState, form: FormData) {
  return userAction(form, "Anonymized.", anonymizeUser);
}

export async function addAdminAction(_previous: ActionState, form: FormData) {
  return userAction(form, "Made an administrator.", addAdmin);
}

export async function removeAdminAction(_previous: ActionState, form: FormData) {
  return userAction(form, "No longer an administrator.", removeAdmin);
}

export async function addEmbedSiteAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await addEmbedSite(getDatabase(), actor, {
        host: text(form, "host").slice(0, 300),
        subdomains: text(form, "subdomains") === "on",
      });
      refresh();
      return { message: "Site added." };
    },
    {
      conflict: "This site is already on the list.",
      validation_failed: "Enter a site name such as example.com. This site itself can't be used.",
    },
  );
}

export async function removeEmbedSiteAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await removeEmbedSite(getDatabase(), actor, z.uuid().parse(text(form, "siteId")));
    refresh();
    return { message: "Site removed." };
  });
}

export async function updateSettingsAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await updateSettings(getDatabase(), actor, {
        name: nameInput.parse(text(form, "name")),
        requireTwoStep: text(form, "requireTwoStep") === "on",
        maxFileMegabytes: z.coerce.number().int().min(1).max(500).parse(text(form, "maxFileMegabytes")),
        trashDays: z.coerce.number().int().min(TRASH_DAYS.min).max(TRASH_DAYS.max).parse(text(form, "trashDays")),
        expectedVersion: version.parse(text(form, "version")),
      });
      refresh();
      return { message: "Saved." };
    },
    {
      conflict:
        "Set up two-step sign-in for yourself before requiring it. If you have, reload and try again.",
    },
  );
}

export async function sendTestEmailAction() {
  return runAction(
    async (actor) => {
      await sendTestEmail(getDatabase(), actor, isEmailEnabled());
      return { message: "The email will be sent shortly." };
    },
    { conflict: "Email is off." },
  );
}

const packId = (form: FormData) => z.uuid().parse(text(form, "packId"));
const packGone = { not_found: "Not found. It may have been deleted already." };

export async function renameIconPackAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await renameIconPack(getDatabase(), actor, { packId: packId(form), name: text(form, "name") });
      refresh();
      return { message: "Renamed." };
    },
    { ...packGone, conflict: "Another pack has this name.", validation_failed: "Use a name of up to 100 characters." },
  );
}

export async function setIconPackRetiredAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const retired = text(form, "retired") === "true";
    await setIconPackRetired(getDatabase(), actor, { packId: packId(form), retired });
    refresh();
    return { message: retired ? "Retired. Drawings keep its icons." : "Restored to the palette." };
  }, packGone);
}

export async function deleteIconPackAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await deleteIconPack(getDatabase(), actor, packId(form));
    refresh();
    return { message: "Deleted. Drawings that used its icons show placeholders." };
  }, packGone);
}

/** Starts deleting an archived space for good (1.5, D3). */
export async function deleteSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await deleteSpace(getDatabase(), actor, {
        spaceId: z.uuid().parse(text(form, "spaceId")),
        confirmName: z.string().max(200).parse(text(form, "confirmName")),
        expectedVersion: version.parse(text(form, "version")),
      });
      refresh();
      return { message: "Deleting. It is gone for everyone now, and is removed within a few minutes." };
    },
    {
      validation_failed: "Type the space's name exactly to confirm.",
      not_found: "Not found. It may have been reactivated or deleted already.",
      conflict: "The space was changed elsewhere. Reload and try again.",
    },
  );
}