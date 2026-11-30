import { getDatabase } from "@/db";
import { AppError } from "@/infrastructure/errors/app-error";
import { countUnread } from "@/modules/notifications/notifications";
import { countWaitingRequests } from "@/modules/spaces/space-requests";

import type { Actor } from "@/modules/permissions/authorize";

/** How many notifications are unread, or undefined for someone who isn't fully signed in. */
export async function loadUnread(actor: Actor): Promise<number | undefined> {
  try {
    return await countUnread(getDatabase(), actor);
  } catch (error) {
    // Signed out, or two-step sign-in became required, since the page checked.
    if (error instanceof AppError) return undefined;
    throw error;
  }
}

/** How many space moves and copies wait for the person to decide, or 0 (D20). */
export async function loadWaitingSpaceRequests(actor: Actor): Promise<number> {
  try {
    return await countWaitingRequests(getDatabase(), actor);
  } catch (error) {
    if (error instanceof AppError) return 0;
    throw error;
  }
}