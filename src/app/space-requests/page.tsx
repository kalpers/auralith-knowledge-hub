import Link from "next/link";

import {
  acceptSpaceCopyAction,
  approveSpaceMoveAction,
  cancelSpaceRequestAction,
  carryOutSpaceMoveAction,
  declineSpaceRequestAction,
} from "@/app/space-requests/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadSpaceRequestsPage } from "@/http/page-data";

const STATUS = {
  "waiting-target": "Waiting for the other SBU",
  "waiting-organization": "Waiting for an organization administrator",
  done: "Done",
  declined: "Declined",
  cancelled: "Cancelled",
} as const;

/**
 * Moves and copies of spaces that the signed-in person asked for or can decide on (D20). Everyone
 * signed in may open it. Each shows only the requests they take part in.
 */
export default async function SpaceRequestsPage() {
  const { actor } = await requirePageAccount();
  const requests = await loadSpaceRequestsPage(actor);
  const open = requests.filter((request) => request.open);
  const closed = requests.filter((request) => !open.includes(request));

  return (
    <Page title="Space moves and copies">
      <Link href="/">Home</Link>
      <Section title="Open">
        {open.length === 0 && <p>Nothing is waiting.</p>}
        <ul>
          {open.map((request) => {
            const id = <input type="hidden" name="requestId" value={request.id} />;
            const steps = new Set(request.steps);
            const label =
              request.kind === "move"
                ? `Move ${request.spaceName} from ${request.fromSbuName} to ${request.toSbuName}`
                : `Copy ${request.spaceName} into ${request.toSbuName}`;
            return (
              <li key={request.id} aria-label={label} className="mb-4 border p-2">
                <p className="font-semibold">{label}</p>
                <p>
                  Named there: {request.name}. Asked by {request.askedBy}.{" "}
                  {request.kind === "copy" ? "Pages they can view" : "Pages"}: {request.pages}, files:{" "}
                  {request.files}. {STATUS[request.status]}.
                </p>
                {steps.has("approve") && (
                  <ActionForm action={approveSpaceMoveAction} submit="Approve the move" hideWhenDone>
                    {id}
                    <Field label="Name in your SBU" name="name" defaultValue={request.name} maxLength={100} />
                  </ActionForm>
                )}
                {steps.has("carry-out") && (
                  <ActionForm action={carryOutSpaceMoveAction} submit="Move it now" hideWhenDone>
                    {id}
                    <p>You don&apos;t get access to the space by moving it.</p>
                    <Field label="Name in the new SBU" name="name" defaultValue={request.name} maxLength={100} />
                  </ActionForm>
                )}
                {steps.has("accept") && (
                  <ActionForm action={acceptSpaceCopyAction} submit="Accept the copy">
                    {id}
                    <Field label="Name in your SBU" name="name" defaultValue={request.name} maxLength={100} />
                  </ActionForm>
                )}
                {steps.has("decline") && (
                  <ActionForm action={declineSpaceRequestAction} submit="Decline" hideWhenDone>
                    {id}
                  </ActionForm>
                )}
                {steps.has("cancel") && (
                  <ActionForm action={cancelSpaceRequestAction} submit="Cancel the request" hideWhenDone>
                    {id}
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
      </Section>
      {closed.length > 0 && (
        <Section title="Recently closed">
          <ul>
            {closed.map((request) => (
              <li key={request.id}>
                {request.kind === "move" ? "Move" : "Copy"} of {request.spaceName} to{" "}
                {request.toSbuName}: {STATUS[request.status]}
                {request.copySpaceId && (
                  <>
                    {" "}
                    <Link href={`/spaces/${request.copySpaceId}`} className="underline">
                      Open the copy
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Page>
  );
}
