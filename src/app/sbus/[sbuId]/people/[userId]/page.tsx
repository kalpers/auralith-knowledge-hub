import Link from "next/link";

import { removeSbuMemberAction } from "@/app/sbus/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { permissionLabel } from "@/components/permission-choices";
import { requirePageAccount } from "@/http/current-actor";
import { loadSbuPersonPage, pageId } from "@/http/page-data";

export default async function SbuPersonPage({
  params,
}: {
  params: Promise<{ sbuId: string; userId: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { sbuId, userId } = await params;
  const { sbu, review } = await loadSbuPersonPage(actor, pageId(sbuId), pageId(userId));

  return (
    <Page title={review.name}>
      <Link href={`/sbus/${sbu.id}`}>{sbu.name}</Link>
      <p>{review.isMember ? "A member of this SBU." : "Not a member of this SBU."}</p>
      <Section title="Other access to this SBU's spaces">
        {review.grants.length === 0 ? (
          <p>None.</p>
        ) : (
          <>
            <p>
              Remove direct access in the space&apos;s settings. Organization groups are managed by
              organization administrators.
            </p>
            <ul>
              {review.grants.map((grant) => (
                <li key={`${grant.spaceId}-${grant.groupName}-${grant.permission}`}>
                  <Link href={`/spaces/${grant.spaceId}/settings`} className="text-link">
                    {grant.spaceName}
                  </Link>
                  : {permissionLabel(grant.permission)},{" "}
                  {grant.through === "direct" ? "direct" : `through group ${grant.groupName}`}
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>
      {review.isMember && sbu.permissions.includes("sbu.manage-members") && (
        <Section title="Remove from this SBU">
          <p>
            Ends access through the SBU and its groups at once. Any access listed above stays until
            you remove it.
          </p>
          <ActionForm action={removeSbuMemberAction} submit="Remove from SBU" hideWhenDone>
            <input type="hidden" name="sbuId" value={sbu.id} />
            <input type="hidden" name="userId" value={userId} />
          </ActionForm>
        </Section>
      )}
    </Page>
  );
}
