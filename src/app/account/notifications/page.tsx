import Link from "next/link";

import {
  setPageWatchAction,
  setPreferencesAction,
  setSpaceWatchAction,
} from "@/app/notifications/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { isEmailEnabled } from "@/config/runtime";
import { requirePageAccount } from "@/http/current-actor";
import { loadNotificationChoicesPage } from "@/http/page-data";
import { NOTIFICATION_KIND_LABELS, NOTIFICATION_KINDS } from "@/modules/notifications/notification-kinds";

export default async function NotificationChoicesPage() {
  const { actor } = await requirePageAccount();
  const { preferences, watches } = await loadNotificationChoicesPage(actor);

  return (
    <Page title="Watching and email">
      <Link href="/account" className="underline">
        My account
      </Link>
      <Section title="Choices">
        <ActionForm
          // Shows what was saved, as the browser resets a form once it is sent.
          key={JSON.stringify(preferences)}
          action={setPreferencesAction}
          submit="Save choices"
        >
          <label>
            <input type="checkbox" name="autoWatch" defaultChecked={preferences.autoWatch} /> Watch
            pages that I create or edit
          </label>
          <fieldset className="flex flex-col gap-2">
            <legend>Email me when</legend>
            {!isEmailEnabled() && <p>Email is off on this installation.</p>}
            {NOTIFICATION_KINDS.map((kind) => (
              <label key={kind}>
                <input
                  type="checkbox"
                  name={`email-${kind}`}
                  defaultChecked={preferences.email[kind]}
                />{" "}
                {NOTIFICATION_KIND_LABELS[kind]}
              </label>
            ))}
          </fieldset>
        </ActionForm>
      </Section>
      <Section title="Watched spaces">
        {watches.spaces.length === 0 && <p>None.</p>}
        <ul>
          {watches.spaces.map((space) => (
            <li key={space.id} aria-label={space.name}>
              <Link href={`/spaces/${space.id}`} className="underline">
                {space.name}
              </Link>
              <ActionForm action={setSpaceWatchAction} submit="Stop watching">
                <input type="hidden" name="spaceId" value={space.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Watched pages">
        {watches.pages.length === 0 && <p>None.</p>}
        {watches.more && <p>Only the latest are shown.</p>}
        <ul>
          {watches.pages.map((page) => (
            <li key={page.id} aria-label={page.title}>
              <Link href={page.path} className="underline">
                {page.title}
              </Link>{" "}
              ({page.spaceName}){page.state === "muted" && ", not watched"}
              <ActionForm
                action={setPageWatchAction}
                submit={page.state === "watching" ? "Stop watching" : "Watch"}
              >
                <input type="hidden" name="pageId" value={page.id} />
                <input
                  type="hidden"
                  name="watching"
                  value={page.state === "watching" ? "" : "on"}
                />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
    </Page>
  );
}
