import Link from "next/link";

import { removeProfileItemAction } from "@/app/people/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadProfilePage, pageId } from "@/http/page-data";
import { initialsOf } from "@/modules/collaboration/live-protocol";
import { formatDay } from "@/components/dates";

/** For everyone signed in (D14). Never an email address. */
export default async function ProfilePage({ params }: { params: Promise<{ userId: string }> }) {
  const { actor } = await requirePageAccount();
  const { userId } = await params;
  const profile = await loadProfilePage(actor, pageId(userId));

  if (profile.anonymized) {
    return (
      <Page title={profile.name}>
        <p>This person&apos;s details were removed.</p>
      </Page>
    );
  }

  return (
    <Page title={profile.name}>
      <div className="flex items-center gap-4">
        {profile.photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- an authorized download, not a static image
          <img src={profile.photo} alt={`Photo of ${profile.name}`} width={96} height={96} className="h-24 w-24 object-cover" />
        ) : (
          <span aria-hidden="true" className="flex h-24 w-24 items-center justify-center border text-2xl">
            {initialsOf(profile.name)}
          </span>
        )}
        <div>
          <p>Initials: {initialsOf(profile.name)}</p>
          {profile.title && <p>{profile.title}</p>}
          {profile.deactivated && <p>Deactivated</p>}
          {profile.isMe && (
            <p className="text-link">
              <Link href="/account">Change my title or photo</Link>
            </p>
          )}
        </div>
      </div>
      {profile.sbus.length > 0 && (
        <Section title="SBUs">
          <ul className="text-link">
            {profile.sbus.map((sbu) => (
              <li key={sbu.id}>
                <Link href={`/sbus/${sbu.id}`}>{sbu.name}</Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Recent work">
        {profile.recentWork.length === 0 ? (
          <p>No pages that you can view.</p>
        ) : (
          <ul>
            {profile.recentWork.map((page) => (
              <li key={page.id}>
                <Link href={page.path} className="text-link">
                  {page.title}
                </Link>{" "}
                in {page.spaceName}, {formatDay(page.at)}
              </li>
            ))}
          </ul>
        )}
      </Section>
      {profile.mayRemove && (profile.title || profile.photo) && (
        <Section title="Administration">
          {profile.title && (
            <ActionForm action={removeProfileItemAction} submit="Remove title">
              <input type="hidden" name="userId" value={profile.id} />
              <input type="hidden" name="item" value="title" />
            </ActionForm>
          )}
          {profile.photo && (
            <ActionForm action={removeProfileItemAction} submit="Remove photo">
              <input type="hidden" name="userId" value={profile.id} />
              <input type="hidden" name="item" value="photo" />
            </ActionForm>
          )}
        </Section>
      )}
    </Page>
  );
}
