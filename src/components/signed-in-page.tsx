import Link from "next/link";
import type { ReactNode } from "react";

import { loadUnread } from "@/http/unread";
import { COUNTED } from "@/modules/notifications/notifications";

import { Page as PlainPage } from "./fields";

/** A screen for signed-in people, with a link to their notifications. Each still checks access. */
export async function Page({ title, children }: { title: string; children: ReactNode }) {
  const count = await loadUnread();
  return (
    <PlainPage title={title}>
      {count !== undefined && (
        <nav aria-label="Notifications" className="mb-2">
          <Link href="/notifications" className="underline">
            {count === 0
              ? "Notifications"
              : `Notifications (${count >= COUNTED ? `${COUNTED - 1}+` : count} unread)`}
          </Link>
        </nav>
      )}
      {children}
    </PlainPage>
  );
}
