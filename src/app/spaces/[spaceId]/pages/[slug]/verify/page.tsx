import Link from "next/link";

import {
  clearVerificationAction,
  markOutdatedAction,
  verifyPageAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Button, Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { VerificationTag } from "@/components/verification-tag";
import { requirePageAccount } from "@/http/current-actor";
import { loadVerifyPage, pageId, pageSlug, pageText } from "@/http/page-data";
import { MAX_OUTDATED_REASON } from "@/modules/pages/verification-rules";
import { formatDay } from "@/components/dates";

/** For people who can edit the page (D2). Everyone else gets "Not found or no access" or a refusal. */
export default async function VerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const find = pageText((await searchParams).find);
  const data = await loadVerifyPage(actor, pageId(spaceId), pageSlug(slug), find);
  const { verification, owner, me } = data;
  const choices = [
    ...(owner.canEdit ? [{ id: owner.id, name: `${owner.name} (owner now)` }] : []),
    ...(me.id !== owner.id ? [{ id: me.id, name: `${me.name} (you)` }] : []),
    ...data.candidates.filter((person) => person.id !== owner.id && person.id !== me.id),
  ];

  return (
    <Page inSpace={await params} title="Verify">
      <p>
        <Link href={data.page.path} className="text-link">
          {data.page.title}
        </Link>
        <VerificationTag state={verification.state} />
      </p>
      {verification.state && (
        <p>
          {verification.state === "outdated" ? "Marked Outdated" : "Verified"} by {verification.by} on{" "}
          {formatDay(verification.at)}
          {verification.validUntil && `, valid until ${formatDay(verification.validUntil)} (UTC)`}.
        </p>
      )}
      {!data.page.published ? (
        <p>Publish the page before verifying it.</p>
      ) : (
        <>
          <Section title="Verify">
            <p>
              The owner is reminded 14 days before the date. After it, the page shows Needs review
              until someone verifies it again or marks it Outdated. Publishing doesn&apos;t change
              the date.
            </p>
            {!owner.canEdit && <p>The owner, {owner.name}, can no longer edit this page. Choose another.</p>}
            <ActionForm action={verifyPageAction} submit="Verify">
              <input type="hidden" name="pageId" value={data.page.id} />
              <Field
                label="Valid until (UTC)"
                name="validUntil"
                type="date"
                defaultValue={data.defaultValidUntil}
                min={data.range.min}
                max={data.range.max}
              />
              <fieldset className="my-2 rounded-lg border border-line p-4">
                <legend>Page owner</legend>
                {choices.map((person, index) => (
                  <label key={person.id} className="block">
                    <input
                      type="radio"
                      name="ownerUserId"
                      value={person.id}
                      defaultChecked={index === 0}
                      required
                    />{" "}
                    {person.name}
                  </label>
                ))}
              </fieldset>
            </ActionForm>
            <form autoComplete="off" method="get" role="search" className="my-3 flex flex-col items-start gap-2">
              <Field
                label="Find another owner among people who can edit this page"
                name="find"
                defaultValue={find}
                minLength={2}
                maxLength={100}
              />
              <Button>Find</Button>
            </form>
          </Section>
          <Section title="Mark Outdated">
            <ActionForm action={markOutdatedAction} submit="Mark Outdated">
              <input type="hidden" name="pageId" value={data.page.id} />
              <label className="block w-full max-w-md text-sm font-medium">
                Reason, shown on the page (optional)
                <textarea
                  autoComplete="off"
                  name="reason"
                  maxLength={MAX_OUTDATED_REASON}
                  defaultValue={verification.reason ?? ""}
                  className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
                />
              </label>
            </ActionForm>
          </Section>
          {verification.state && (
            <Section title="Remove the tag">
              <ActionForm action={clearVerificationAction} submit="Remove the tag">
                <input type="hidden" name="pageId" value={data.page.id} />
              </ActionForm>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}
