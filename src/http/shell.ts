import { cache } from "react";

import type { ShellAccount } from "@/components/app-bar";

import { getCurrentActor, requirePageAccount } from "./current-actor";
import { loadUnread, loadWaitingSpaceRequests } from "./unread";

/**
 * What the top bar shows, or undefined for someone who isn't fully signed in. Signed-in screens
 * have already called `requirePageAccount`, so this reuses its answer. Kept for the request, so a
 * screen can start it early and have it load beside its own data (Phase 18 D11).
 */
export const loadShell = cache(async (): Promise<{ account: ShellAccount; unread: number; waiting: number } | undefined> => {
  if (!(await getCurrentActor())) return undefined;
  // The screen's actor, so the counts share its checks for this request (Phase 18 A1).
  const { actor, account } = await requirePageAccount();
  const [unread, waiting] = await Promise.all([loadUnread(actor), loadWaitingSpaceRequests(actor)]);
  if (unread === undefined) return undefined;
  return {
    account: {
      id: account.id,
      name: account.name,
      email: account.email,
      photo: account.photo,
      appearance: account.appearance,
      permissions: account.permissions,
    },
    unread,
    waiting,
  };
});
