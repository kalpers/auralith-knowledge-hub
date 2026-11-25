import Link from "next/link";

import { createGroupAction } from "@/app/sbus/actions";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadOrganizationGroupsPage } from "@/http/page-data";

export default async function OrganizationGroupsPage() {
  const { actor } = await requirePageAccount();
  const groups = await loadOrganizationGroupsPage(actor);

  return (
    <Page title="Organization groups">
      <Link href="/">Home</Link>
      <ul className="my-4 underline">
        {groups.map((group) => (
          <li key={group.id}>
            <Link href={`/groups/${group.id}`}>
              {group.name} ({group.memberCount})
            </Link>
          </li>
        ))}
      </ul>
      <ActionForm action={createGroupAction} submit="Create group">
        <Field label="Group name" name="name" maxLength={100} />
      </ActionForm>
    </Page>
  );
}
