import type { ShellAccount } from "@/components/app-bar";

import { getCurrentActor, requirePageAccount } from "./current-actor";
import { loadUnread, loadWaitingSpaceRequests } from "./unread";

/**
 * What the top bar shows, or undefined for someone who isn't fully signed in. Signed-in screens
 * have already called `requirePageAccount`, so this reuses its answer.
 */
export async function loadShell(): Promise<{ account: ShellAccount; unread: number; waiting: number } | undefined> {
  if (!(await getCurrentActor())) return undefined;
  const unread = await loadUnread();
  if (unread === undefined) return undefined;
  const { account } = await requirePageAccount();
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
    waiting: await loadWaitingSpaceRequests(),
  };
}
