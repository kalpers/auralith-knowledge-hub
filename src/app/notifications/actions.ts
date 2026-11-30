"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { isEmailEnabled } from "@/config/runtime";
import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { NOTIFICATION_KINDS, type NotificationKind } from "@/modules/notifications/notification-kinds";
import {
  markAllRead,
  markNotificationRead,
  openNotification,
} from "@/modules/notifications/notifications";
import { setMyPreferences } from "@/modules/notifications/preferences";
import { findShareTargets, MAX_SHARED_WITH, sharePage } from "@/modules/notifications/sharing";
import { setPageWatch, setSpaceWatch } from "@/modules/notifications/watching";
import { requestAccessFor } from "@/modules/pages/access-requests";

const id = (form: FormData, name: string) => z.uuid().parse(text(form, name));
const on = (form: FormData, name: string) => text(form, name) === "on";
const refresh = () => revalidatePath("/", "layout");
const gone = { not_found: "This notification is no longer here." };

export async function openNotificationAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const { path } = await openNotification(getDatabase(), actor, id(form, "notificationId"));
    return { message: "", path };
  }, gone);
}

export async function markReadAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await markNotificationRead(getDatabase(), actor, id(form, "notificationId"));
    refresh();
    return { message: "" };
  }, gone);
}

export async function markAllReadAction() {
  return runAction(async (actor) => {
    await markAllRead(getDatabase(), actor);
    refresh();
    return { message: "All marked read." };
  });
}

export async function setPageWatchAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const watching = on(form, "watching");
    await setPageWatch(getDatabase(), actor, { pageId: id(form, "pageId"), watching });
    refresh();
    return { message: watching ? "You watch this page." : "You don't watch this page." };
  });
}

export async function setSpaceWatchAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const watching = on(form, "watching");
    await setSpaceWatch(getDatabase(), actor, { spaceId: id(form, "spaceId"), watching });
    refresh();
    return { message: watching ? "You watch this space." : "You don't watch this space." };
  });
}

export async function setPreferencesAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await setMyPreferences(getDatabase(), actor, {
      autoWatch: on(form, "autoWatch"),
      email: Object.fromEntries(
        NOTIFICATION_KINDS.map((kind) => [kind, on(form, `email-${kind}`)]),
      ) as Record<NotificationKind, boolean>,
    });
    refresh();
    return { message: "Saved." };
  });
}

const findInput = z.object({ pageId: z.uuid(), query: z.string().max(100) });

export async function findShareTargetsAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    ...(await findShareTargets(getDatabase(), actor, findInput.parse(input))),
  }));
}

const ids = z.array(z.uuid()).max(MAX_SHARED_WITH);
const shareInput = z.object({
  pageId: z.uuid(),
  userIds: ids,
  groupIds: ids,
  note: z
    .string()
    .trim()
    .max(500)
    .regex(/^[\P{C}\r\n\t]*$/u),
  key: z.string().min(16).max(100),
});

export async function sharePageAction(input: unknown) {
  return runAction(
    async (actor) => {
      const { note, ...share } = shareInput.parse(input);
      const shared = await sharePage(getDatabase(), actor, {
        ...share,
        note: note || null,
        emailEnabled: isEmailEnabled(),
      });
      return { message: "Shared.", shared };
    },
    {
      not_found: "Not shared. The page, or someone you chose, is no longer available.",
      validation_failed: `Choose up to ${MAX_SHARED_WITH} people or groups, and a note of up to 500 characters.`,
    }, { person: "share" },
  );
}

const askInput = z.object({ pageId: z.uuid(), userId: z.uuid() });

export async function requestAccessForAction(input: unknown) {
  return runAction(
    async (actor) => {
      await requestAccessFor(getDatabase(), actor, {
        ...askInput.parse(input),
        emailEnabled: isEmailEnabled(),
      });
      return { message: "Asked." };
    },
    { conflict: "You have too many open requests. Wait until some are answered." }, { person: "share" },
  );
}
