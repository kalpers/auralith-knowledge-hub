import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadNotificationsPage, pageText } from "@/http/page-data";
import { notificationText } from "@/modules/notifications/notification-text";

import { markAllReadAction, markReadAction, openNotificationAction } from "./actions";

const time = (value: Date) => value.toISOString().slice(0, 16).replace("T", " ");

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const result = await loadNotificationsPage(actor, pageText((await searchParams).before));

  return (
    <Page title="Notifications">
      <p className="flex gap-3 underline">
        <Link href="/">Home</Link>
        <Link href="/account/notifications">Watching and email</Link>
      </p>
      {result.notifications.length === 0 ? (
        <p className="my-4">Nothing here.</p>
      ) : (
        <ActionForm action={markAllReadAction} submit="Mark all read" />
      )}
      <ul>
        {result.notifications.map((notice) => {
          const what = notificationText(notice);
          return (
            <li key={notice.id} aria-label={what} className="my-3 border p-2">
              <p>
                {!notice.readAt && <strong>Unread: </strong>}
                {what}.
              </p>
              <p>{time(notice.updatedAt)} UTC</p>
              {notice.note && <p className="whitespace-pre-wrap">Note: {notice.note}</p>}
              {notice.excerpt && <blockquote className="border-l-4 pl-2">{notice.excerpt}</blockquote>}
              <ActionForm action={openNotificationAction} submit="Open">
                <input type="hidden" name="notificationId" value={notice.id} />
              </ActionForm>
              {!notice.readAt && (
                <ActionForm action={markReadAction} submit="Mark read">
                  <input type="hidden" name="notificationId" value={notice.id} />
                </ActionForm>
              )}
            </li>
          );
        })}
      </ul>
      {result.before && (
        <Link href={`/notifications?before=${result.before}`} className="underline">
          Older notifications
        </Link>
      )}
    </Page>
  );
}
