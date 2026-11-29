import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { AppearanceChoice } from "@/components/appearance-choice";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { PhotoUpload } from "@/components/photo-upload";
import { TwoStepSetup } from "@/components/two-step-setup";
import { requirePageAccount } from "@/http/current-actor";
import { loadProfilePage } from "@/http/page-data";

import {
  changeNameAction,
  changePasswordAction,
  changeTitleAction,
  removePhotoAction,
  endOtherSessionsAction,
  endSessionAction,
  removeTwoStepAction,
  renewRecoveryCodesAction,
} from "./actions";
import { formatTime } from "@/components/dates";

const time = (value: Date) => formatTime(new Date(value));

function CurrentPassword() {
  return (
    <Field
      label="Current password"
      name="currentPassword"
      type="password"
      autoComplete="current-password"
    />
  );
}

export default async function AccountPage() {
  const { actor, account } = await requirePageAccount();
  const profile = await loadProfilePage(actor, account.id);
  const title = profile.anonymized ? null : profile.title;
  const photo = profile.anonymized ? null : profile.photo;

  return (
    <Page title="My account">
      <p className="links flex flex-wrap gap-x-4 gap-y-1">
        <Link href="/account/notifications">Watching and email</Link>
        <Link href={`/people/${account.id}`}>My profile</Link>
      </p>
      <Section title="Name">
        <p>Email: {account.email}</p>
        <ActionForm action={changeNameAction} submit="Save name">
          <Field label="Name" name="name" defaultValue={account.name} maxLength={100} />
        </ActionForm>
      </Section>
      <Section title="Profile">
        <p>Everyone who can sign in can see your name, title and photo on your profile.</p>
        <ActionForm action={changeTitleAction} submit="Save title">
          <Field label="Title, such as your role (optional)" name="title" defaultValue={title ?? ""} maxLength={100} required={false} />
        </ActionForm>
        {photo && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- an authorized download, not a static image */}
            <img src={photo} alt="Your photo" width={96} height={96} className="my-2 h-24 w-24 object-cover" />
            <ActionForm action={removePhotoAction} submit="Remove photo" />
          </>
        )}
        <PhotoUpload />
      </Section>
      <Section title="Appearance">
        <p className="mb-3 text-sm text-muted">Light or dark, or the same as your device. Kept for you on every device.</p>
        <AppearanceChoice current={account.appearance} inline />
      </Section>
      <Section title="Password">
        <ActionForm action={changePasswordAction} submit="Change password">
          <CurrentPassword />
          <Field
            label="New password (at least 12 characters)"
            name="newPassword"
            type="password"
            autoComplete="new-password"
          />
        </ActionForm>
      </Section>
      <Section title="Two-step sign-in">
        {account.hasTwoStep ? (
          <>
            <p>On. {account.unusedRecoveryCodes} recovery codes left.</p>
            <ActionForm action={renewRecoveryCodesAction} submit="Make new recovery codes">
              <CurrentPassword />
            </ActionForm>
            <ActionForm action={removeTwoStepAction} submit="Turn off two-step sign-in">
              <CurrentPassword />
            </ActionForm>
          </>
        ) : (
          <TwoStepSetup />
        )}
      </Section>
      <Section title="Sessions">
        <ul>
          {account.sessions.map((session) => (
            <li key={session.id}>
              Signed in {time(session.createdAt)}, last used {time(session.lastUsedAt)}
              {session.current ? ", this session" : ""}
              {!session.current && (
                <ActionForm action={endSessionAction} submit="End session">
                  <input type="hidden" name="sessionId" value={session.id} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
        <ActionForm action={endOtherSessionsAction} submit="Sign out everywhere else" />
      </Section>
    </Page>
  );
}
