import { getDatabase } from "@/db";
import { AppError } from "@/infrastructure/errors/app-error";
import { countUnread } from "@/modules/notifications/notifications";

import { getCurrentActor } from "./current-actor";

/** How many notifications are unread, or undefined for someone who isn't fully signed in. */
export async function loadUnread(): Promise<number | undefined> {
  const actor = await getCurrentActor();
  if (!actor) return undefined;
  try {
    return await countUnread(getDatabase(), actor);
  } catch (error) {
    // Signed out, or two-step sign-in became required, since the page checked.
    if (error instanceof AppError) return undefined;
    throw error;
  }
}
