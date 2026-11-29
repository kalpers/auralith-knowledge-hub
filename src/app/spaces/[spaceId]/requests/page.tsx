import Link from "next/link";

import {
  dismissRequestAction,
  removeRestrictionAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadRequestsPage, pageId } from "@/http/page-data";
import { formatDay } from "@/components/dates";

const day = (value: Date) => formatDay(value);

export default async function RequestsPage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { actor } = await requirePageAccount();
  const { spaceId } = await params;
  const { requests, restrictions } = await loadRequestsPage(actor, pageId(spaceId));

  return (
    <Page inSpace={await params} title="Access requests and restricted pages">
      <Link href={`/spaces/${spaceId}/settings`}>Settings and access</Link>
      <Section title="Access requests">
        <ul>
          {requests.map((request) => (
            <li key={request.id} className="my-2">
              {request.askedBy
                ? `${request.askedBy} asked for ${request.requester} (${request.requesterEmail})`
                : `${request.requester} (${request.requesterEmail}) asked`}{" "}
              on {day(request.createdAt)} for{" "}
              {request.title ?? "a restricted page"}
              {request.note && `: ${request.note}`}
              <ActionForm action={dismissRequestAction} submit="Dismiss request">
                <input type="hidden" name="requestId" value={request.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Restricted pages you can't edit">
        <p>Removing a restriction is recorded, and the page&apos;s owner is told.</p>
        <ul>
          {restrictions.map((item) => (
            <li key={item.id} className="my-2">
              {item.title ?? "Restricted page"}: {item.kind} restriction set on{" "}
              {day(item.createdAt)} by {item.setBy}
              <ActionForm action={removeRestrictionAction} submit="Remove restriction">
                <input type="hidden" name="restrictionId" value={item.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
    </Page>
  );
}
