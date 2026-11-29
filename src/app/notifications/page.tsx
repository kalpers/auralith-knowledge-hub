import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { Empty } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadNotificationsPage, pageText } from "@/http/page-data";
import { notificationText } from "@/modules/notifications/notification-text";

import { markAllReadAction, markReadAction, openNotificationAction } from "./actions";
import { formatTime } from "@/components/dates";

const time = (value: Date) => formatTime(new Date(value));

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const result = await loadNotificationsPage(actor, pageText((await searchParams).before));

  return (
    <Page title="Notifications">
      <p className="links flex flex-wrap gap-x-4 gap-y-1">
        <Link href="/account/notifications">Watching and email</Link>
      </p>
      {result.notifications.length === 0 ? (
        <div className="my-4">
          <Empty>Nothing here.</Empty>
        </div>
      ) : (
        <ActionForm action={markAllReadAction} submit="Mark all read" />
      )}
      <ul className="space-y-2">
        {result.notifications.map((notice) => {
          const what = notificationText(notice);
          return (
            <li
              key={notice.id}
              aria-label={what}
              className={`rounded-lg border border-line p-4 ${notice.readAt ? "" : "border-l-4 border-l-accent bg-accent-soft/40"}`}
            >
              <p>
                {!notice.readAt && <strong>Unread: </strong>}
                {what}.
              </p>
              <p className="text-sm text-muted">{time(notice.updatedAt)}</p>
              {notice.note && <p className="mt-1 whitespace-pre-wrap">Note: {notice.note}</p>}
              {notice.excerpt && <blockquote className="mt-2 border-l-4 border-line pl-3 text-muted">{notice.excerpt}</blockquote>}
              <div className="mt-2 flex flex-wrap gap-2">
                <ActionForm action={openNotificationAction} submit="Open" inline kind="primary">
                  <input type="hidden" name="notificationId" value={notice.id} />
                </ActionForm>
                {!notice.readAt && (
                  <ActionForm action={markReadAction} submit="Mark read" inline>
                    <input type="hidden" name="notificationId" value={notice.id} />
                  </ActionForm>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {result.before && (
        <Link href={`/notifications?before=${result.before}`} className="text-link">
          Older notifications
        </Link>
      )}
    </Page>
  );
}
