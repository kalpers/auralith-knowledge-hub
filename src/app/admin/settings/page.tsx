import Link from "next/link";

import {
  addEmbedSiteAction,
  removeEmbedSiteAction,
  sendTestEmailAction,
  updateSettingsAction,
} from "@/app/admin/actions";
import { setSearchLanguageAction } from "@/app/search/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { isEmailEnabled, isScanningEnabled } from "@/config/runtime";
import { requirePageAccount } from "@/http/current-actor";
import { loadSettingsPage } from "@/http/page-data";
import { retentionPeriods, TRASH_DAYS } from "@/modules/organization/retention";
import { SEARCH_LANGUAGE_LABELS, SEARCH_LANGUAGES } from "@/modules/search/search-rules";

export default async function SettingsPage() {
  const { actor } = await requirePageAccount();
  const settings = await loadSettingsPage(actor);
  const kept = retentionPeriods(settings.trashDays);

  return (
    <Page title="Organization settings">
      <ActionForm action={updateSettingsAction} submit="Save">
        <input type="hidden" name="version" value={settings.version} />
        <Field label="Name" name="name" defaultValue={settings.name} maxLength={100} />
        <label>
          <input
            key={String(settings.requireTwoStep)}
            type="checkbox"
            name="requireTwoStep"
            defaultChecked={settings.requireTwoStep}
          />{" "}
          Require two-step sign-in for everyone
        </label>
        <p>{settings.peopleWithoutTwoStep} active users don&apos;t have it set up.</p>
        <Field
          label="Largest file, in MB (1 to 500)"
          name="maxFileMegabytes"
          type="number"
          min={1}
          max={500}
          defaultValue={settings.maxFileMegabytes}
        />
        <p>
          {isScanningEnabled()
            ? "Uploads are scanned for viruses, and refused while the scanner can't be reached."
            : "Warning: uploads aren't scanned for viruses. The person who runs the server can turn scanning on."}
        </p>
        <Field
          label={`Keep trash for, in days (${TRASH_DAYS.min} to ${TRASH_DAYS.max})`}
          name="trashDays"
          type="number"
          min={TRASH_DAYS.min}
          max={TRASH_DAYS.max}
          defaultValue={settings.trashDays}
        />
      </ActionForm>
      <Section title="Data kept">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt>Audit log</dt>
          <dd>Always. It can&apos;t be changed or removed.</dd>
          <dt>Pages and files in trash</dt>
          <dd>{kept.trashDays} days, then deleted for good</dd>
          <dt>Discarded drafts</dt>
          <dd>{kept.discardedDraftDays} days</dd>
          <dt>Notifications</dt>
          <dd>{kept.notificationDays} days, read or not</dd>
          <dt>Sign-in sessions</dt>
          <dd>{kept.sessionDays} days at most</dd>
          <dt>Email and notices already sent</dt>
          <dd>{kept.deliveredDays} days in the send queue</dd>
        </dl>
        <p>Backups keep everything they hold for as long as the backups themselves are kept.</p>
      </Section>
      <Section title="Search language">
        <p>Changing it rebuilds search for every page, comment and file at once.</p>
        <ActionForm action={setSearchLanguageAction} submit="Save search language">
          <fieldset>
            <legend>How search matches words</legend>
            {SEARCH_LANGUAGES.map((language) => (
              <label key={`${language}-${settings.searchLanguage}`} className="block">
                <input
                  type="radio"
                  name="language"
                  value={language}
                  defaultChecked={settings.searchLanguage === language}
                />{" "}
                {SEARCH_LANGUAGE_LABELS[language]}
              </label>
            ))}
          </fieldset>
        </ActionForm>
      </Section>
      <Section title="Sites that pages may embed">
        <p>Removing a site turns its embeds into links on every page at once.</p>
        <ul>
          {settings.embedSites.map((site) => (
            <li key={site.id} aria-label={site.host}>
              {site.host}
              {site.subdomains && " and its subdomains"}
              <ActionForm action={removeEmbedSiteAction} submit="Remove site">
                <input type="hidden" name="siteId" value={site.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
        <ActionForm action={addEmbedSiteAction} submit="Add site">
          <Field label="Site name" name="host" placeholder="example.com" maxLength={253} />
          <label>
            <input type="checkbox" name="subdomains" /> Also its subdomains
          </label>
        </ActionForm>
      </Section>
      <Section title="Templates">
        <p>
          Organization templates, and which starter templates are offered, are on{" "}
          <Link href="/admin/templates" className="text-link">
            Organization templates
          </Link>
          .
        </p>
      </Section>
      <Section title="Email">
        {isEmailEnabled() ? (
          <ActionForm action={sendTestEmailAction} submit="Send me a test email" />
        ) : (
          <p>Email is off. Invitations and resets use links you hand over.</p>
        )}
      </Section>
    </Page>
  );
}
