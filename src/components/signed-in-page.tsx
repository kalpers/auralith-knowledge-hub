import Link from "next/link";
import type { ReactNode } from "react";

import { loadUnread, loadWaitingSpaceRequests } from "@/http/unread";
import { COUNTED } from "@/modules/notifications/notifications";

import { Page as PlainPage } from "./fields";
import { QuickFind } from "./quick-find";

/**
 * A screen for signed-in people, with search, quick find, favorites, recent items and notifications.
 * Each still checks access.
 */
export async function Page({ title, children }: { title: string; children: ReactNode }) {
  const count = await loadUnread();
  const waiting = count === undefined ? 0 : await loadWaitingSpaceRequests();
  return (
    <PlainPage title={title}>
      {count !== undefined && (
        <header className="mb-2 flex flex-wrap items-center gap-3">
          <form method="get" action="/search" role="search" className="flex gap-2">
            <input
              name="q"
              aria-label="Search"
              placeholder="Search"
              maxLength={200}
              className="border p-1"
            />
            <button className="border px-3 py-1">Search</button>
          </form>
          <QuickFind />
          <nav aria-label="Your places" className="flex gap-3 underline">
            <Link href="/">Home</Link>
            <Link href="/tasks">My tasks</Link>
            <Link href="/favorites">Favorites</Link>
            <Link href="/recent">Recent</Link>
          </nav>
          <nav aria-label="Notifications" className="underline">
            <Link href="/notifications">
              {count === 0
                ? "Notifications"
                : `Notifications (${count >= COUNTED ? `${COUNTED - 1}+` : count} unread)`}
            </Link>
          </nav>
          {waiting > 0 && (
            <nav aria-label="Space requests" className="underline">
              <Link href="/space-requests">{`Space requests (${waiting} waiting)`}</Link>
            </nav>
          )}
        </header>
      )}
      {children}
    </PlainPage>
  );
}
