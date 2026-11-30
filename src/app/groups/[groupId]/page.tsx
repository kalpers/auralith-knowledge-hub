import Link from "next/link";

import {
  addGroupMemberAction,
  deleteGroupAction,
  removeGroupMemberAction,
  renameGroupAction,
} from "@/app/sbus/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { AuditLinks } from "@/components/audit-links";
import { Page } from "@/components/signed-in-page";
import { PeopleSearch } from "@/components/people-search";
import { requirePageAccount } from "@/http/current-actor";
import { loadGroupPage, pageId, pageText } from "@/http/page-data";

export default async function GroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<{ find?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const find = pageText((await searchParams).find);
  const { group, candidates } = await loadGroupPage(
    actor,
    pageId((await params).groupId),
    find,
  );
  const id = <input type="hidden" name="groupId" value={group.id} />;

  return (
    <Page title={group.name}>
      {group.sbuId ? (
        <Link href={`/sbus/${group.sbuId}`}>SBU</Link>
      ) : (
        <Link href="/admin/groups">Organization groups</Link>
      )}
      <AuditLinks actor={actor} sbuId={group.sbuId} targetId={group.id} />
      <Section title="Members">
        <ul>
          {group.members.map((member) => (
            <li key={member.userId} aria-label={member.name}>
              {member.name} ({member.email}), {member.status}
              <ActionForm action={removeGroupMemberAction} submit="Remove">
                {id}
                <input type="hidden" name="userId" value={member.userId} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Add people">
        {!group.sbuId && <PeopleSearch query={find} />}
        <ul>
          {candidates.map((person) => (
            <li key={person.id}>
              {person.name} ({person.email})
              <ActionForm action={addGroupMemberAction} submit={`Add ${person.name}`}>
                {id}
                <input type="hidden" name="userId" value={person.id} />
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Settings">
        <ActionForm action={renameGroupAction} submit="Rename group">
          {id}
          <input type="hidden" name="version" value={group.version} />
          <Field label="Group name" name="name" defaultValue={group.name} maxLength={100} />
        </ActionForm>
        <p>Deleting this group ends access to {group.spaceCount} spaces. It can&apos;t be undone.</p>
        <ActionForm action={deleteGroupAction} submit="Delete group" hideWhenDone>
          {id}
        </ActionForm>
      </Section>
    </Page>
  );
}
