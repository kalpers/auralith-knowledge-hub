import Link from "next/link";

import {
  addSbuMemberAction,
  createGroupAction,
  removeSbuMemberAction,
  renameSbuAction,
  renewSbuInvitationAction,
  setSbuRoleAction,
} from "@/app/sbus/actions";
import { createSpaceAction } from "@/app/spaces/actions";
import { ActionForm } from "@/components/action-form";
import { DeliveryChoice } from "@/components/delivery-choice";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { isEmailEnabled } from "@/config/runtime";
import { requirePageAccount } from "@/http/current-actor";
import { loadSbuPage, pageId } from "@/http/page-data";

export default async function SbuPage({ params }: { params: Promise<{ sbuId: string }> }) {
  const { actor, account } = await requirePageAccount();
  const { sbu, members, groups, spaces } = await loadSbuPage(actor, pageId((await params).sbuId));
  const may = new Set<string>(sbu.permissions);
  const id = <input type="hidden" name="sbuId" value={sbu.id} />;
  // Phase 17 D3: SBU admins see their SBU's log; organization admins the whole log, filtered.
  const auditLink = may.has("sbu.view-audit")
    ? `/sbus/${sbu.id}/audit`
    : account.permissions.includes("audit.view")
      ? `/admin/audit?sbu=${sbu.id}`
      : undefined;

  return (
    <Page title={sbu.name}>
      <Link href="/sbus">SBUs</Link>
      {may.has("sbu.manage-templates") && (
        <p className="text-link">
          <Link href={`/sbus/${sbu.id}/templates`}>Templates for this SBU</Link>
        </p>
      )}
      {auditLink && (
        <p className="text-link">
          <Link href={auditLink}>Audit log for this SBU</Link>
        </p>
      )}
      <Section title="Spaces">
        <ul className="text-link">
          {spaces.map((space) => (
            <li key={space.id}>
              <Link href={`/spaces/${space.id}`}>{space.name}</Link>
            </li>
          ))}
        </ul>
        {may.has("sbu.create-space") && (
          <ActionForm action={createSpaceAction} submit="Create space">
            {id}
            <Field label="Space name" name="name" maxLength={100} />
            <Field label="Description" name="description" required={false} maxLength={1000} />
          </ActionForm>
        )}
      </Section>
      {members && (
        <Section title="Members">
          <ul>
            {members.map((member) => {
              const person = (
                <>
                  {id}
                  <input type="hidden" name="userId" value={member.userId} />
                </>
              );
              return (
                <li key={member.userId} aria-label={member.name} className="mb-4 rounded-lg border border-line p-4">
                  {member.name} ({member.email}), {member.role}, {member.status}
                  {may.has("sbu.manage-members") && (
                    <>
                      {member.status === "invited" && (
                        <ActionForm action={renewSbuInvitationAction} submit="Make a new invitation">
                          {person}
                          <DeliveryChoice emailEnabled={isEmailEnabled()} />
                        </ActionForm>
                      )}
                      {(member.status === "active" || member.role === "admin") && (
                        <ActionForm
                          action={setSbuRoleAction}
                          submit={
                            member.role === "admin" ? "Remove SBU administrator" : "Make SBU administrator"
                          }
                        >
                          {person}
                          <input
                            type="hidden"
                            name="role"
                            value={member.role === "admin" ? "member" : "admin"}
                          />
                        </ActionForm>
                      )}
                      {may.has("sbu.review-access") ? (
                        <Link
                          href={`/sbus/${sbu.id}/people/${member.userId}`}
                          className="text-link"
                        >
                          Review or remove
                        </Link>
                      ) : (
                        <ActionForm
                          action={removeSbuMemberAction}
                          submit="Remove from SBU"
                          hideWhenDone
                        >
                          {person}
                        </ActionForm>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {may.has("sbu.manage-members") && (
            <ActionForm action={addSbuMemberAction} submit="Add or invite">
              {id}
              <p>Someone who already has an account is added at once. Anyone else is invited.</p>
              <Field label="Name" name="name" maxLength={100} />
              <Field label="Email" name="email" type="email" maxLength={254} />
              <DeliveryChoice emailEnabled={isEmailEnabled()} />
            </ActionForm>
          )}
        </Section>
      )}
      {groups && (
        <Section title="Groups">
          <ul className="text-link">
            {groups.map((group) => (
              <li key={group.id}>
                <Link href={`/groups/${group.id}`}>
                  {group.name} ({group.memberCount})
                </Link>
              </li>
            ))}
          </ul>
          <ActionForm action={createGroupAction} submit="Create group">
            {id}
            <Field label="Group name" name="name" maxLength={100} />
          </ActionForm>
        </Section>
      )}
      {may.has("sbu.manage-settings") && (
        <Section title="Settings">
          <ActionForm action={renameSbuAction} submit="Rename SBU">
            {id}
            <input type="hidden" name="version" value={sbu.version} />
            <Field label="SBU name" name="name" defaultValue={sbu.name} maxLength={100} />
          </ActionForm>
        </Section>
      )}
    </Page>
  );
}
