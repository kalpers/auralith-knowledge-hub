import Link from "next/link";
import type { ReactNode } from "react";

import {
  archiveSpaceAction,
  reactivateSpaceAction,
  requestSpaceMoveAction,
  setSpaceAccessAction,
  updateSpaceAction,
} from "@/app/spaces/actions";
import { ActionForm } from "@/components/action-form";
import { Field, Section } from "@/components/fields";
import { AuditLinks } from "@/components/audit-links";
import { Page } from "@/components/signed-in-page";
import { PeopleSearch } from "@/components/people-search";
import { PermissionChoices, permissionLabel } from "@/components/permission-choices";
import { requirePageAccount } from "@/http/current-actor";
import { loadSpaceSettingsPage, pageId, pageText } from "@/http/page-data";
import {
  GRANTABLE_PERMISSIONS,
  type GrantablePermission,
  type SpacePrincipal,
} from "@/modules/permissions/space-permissions";

const key = (principal: SpacePrincipal) =>
  principal.type === "everyone" ? "everyone" : `${principal.type}:${principal.id}`;

export default async function SpaceSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string }>;
  searchParams: Promise<{ find?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const find = pageText((await searchParams).find);
  const { space, access, people, sbus } = await loadSpaceSettingsPage(
    actor,
    pageId((await params).spaceId),
    find,
  );
  const mayAdminister = space.permissions.includes("space.administer");
  const held = new Set(access.entries.map((entry) => key(entry.principal)));

  const options = (principal: SpacePrincipal): readonly GrantablePermission[] => {
    if (principal.type === "everyone") return ["space.view"];
    if (space.type === "personal") return GRANTABLE_PERMISSIONS.slice(0, -1);
    if (principal.type === "sbu" && principal.id !== space.sbuId) {
      return GRANTABLE_PERMISSIONS.slice(0, 3);
    }
    return GRANTABLE_PERMISSIONS;
  };
  const common = (principal: SpacePrincipal) => (
    <>
      <input type="hidden" name="spaceId" value={space.id} />
      <input type="hidden" name="version" value={access.version} />
      <input type="hidden" name="principal" value={key(principal)} />
    </>
  );
  const add = (principal: SpacePrincipal, name: string): ReactNode =>
    !held.has(key(principal)) && (
      <li key={key(principal)} aria-label={`Give access: ${name}`} className="mb-2">
        {name}
        <ActionForm action={setSpaceAccessAction} submit={`Give access to ${name}`}>
          {common(principal)}
          <PermissionChoices options={options(principal)} selected={["space.view"]} />
        </ActionForm>
      </li>
    );

  return (
    <Page inSpace={await params} title={`${space.name}: settings`}>
      <Link href={`/spaces/${space.id}`}>{space.name}</Link>
      <AuditLinks actor={actor} sbuId={space.sbuId} targetId={space.id} />
      {mayAdminister && (
        <Section title="Details">
          <ActionForm action={updateSpaceAction} submit="Save details">
            <input type="hidden" name="spaceId" value={space.id} />
            <input type="hidden" name="version" value={space.version} />
            {space.mayRename && (
              <Field label="Space name" name="name" defaultValue={space.name} maxLength={100} />
            )}
            <Field
              label="Description"
              name="description"
              defaultValue={space.description}
              required={false}
              maxLength={1000}
            />
          </ActionForm>
        </Section>
      )}
      <Section title="Who has access">
        {space.type === "sbu" && <p>Administrators of {space.sbuName} always administer this space.</p>}
        <ul>
          {access.entries.map((entry) => (
            <li
              key={key(entry.principal)}
              aria-label={`Access: ${entry.name}`}
              className="mb-4 rounded-lg border border-line p-4"
            >
              {entry.name} ({entry.principal.type}): {entry.permissions.map(permissionLabel).join(", ")}
              {mayAdminister && (
                <ActionForm action={setSpaceAccessAction} submit="Save access">
                  {common(entry.principal)}
                  <PermissionChoices
                    options={options(entry.principal)}
                    selected={entry.permissions}
                  />
                </ActionForm>
              )}
              <ActionForm action={setSpaceAccessAction} submit="Remove access">
                {common(entry.principal)}
              </ActionForm>
            </li>
          ))}
        </ul>
      </Section>
      {mayAdminister && (
        <Section title="Give access">
          <PeopleSearch query={find} />
          <ul>
            {people
              .filter((person) => person.id !== space.ownerUserId)
              .map((person) =>
                add({ type: "user", id: person.id }, `${person.name} (${person.email})`),
              )}
            {space.type === "sbu" && add({ type: "everyone" }, "Everyone")}
            {access.availableSbus.map((sbu) => add({ type: "sbu", id: sbu.id }, sbu.name))}
            {access.availableGroups.map((group) =>
              add({ type: "group", id: group.id }, `${group.name} (group)`),
            )}
          </ul>
        </Section>
      )}
      {space.mayManage && (
        <Section title="Archive">
          {space.status === "active" ? (
            <>
              <p>
                An archived space is read only for everyone. People keep reading what they could,
                and it is left out of search unless asked for. Only an organization administrator
                can delete it.
              </p>
              <ActionForm action={archiveSpaceAction} submit="Archive this space">
                <input type="hidden" name="spaceId" value={space.id} />
                <input type="hidden" name="version" value={space.version} />
              </ActionForm>
            </>
          ) : (
            <ActionForm action={reactivateSpaceAction} submit="Reactivate this space">
              <p>This space is archived, so it is read only.</p>
              <input type="hidden" name="spaceId" value={space.id} />
              <input type="hidden" name="version" value={space.version} />
            </ActionForm>
          )}
        </Section>
      )}
      {space.mayManage && space.status === "active" && (
        <Section title="Move to another SBU">
          <p>
            Often there is no need to move it. You can give another SBU access above, or{" "}
            <Link href={`/spaces/${space.id}/copy`} className="text-link">
              copy this space
            </Link>{" "}
            into it.
          </p>
          <p>
            A move needs an administrator of the other SBU to approve it, then an organization
            administrator to carry it out. Access given to this SBU and its groups then ends, and
            the other SBU&apos;s members get view, comment and edit.
          </p>
          <ActionForm action={requestSpaceMoveAction} submit="Ask to move">
            <input type="hidden" name="spaceId" value={space.id} />
            <label className="block">
              SBU
              <select name="toSbuId" className="mt-1 block rounded-md border border-control bg-canvas px-3 py-2">
                {sbus
                  .filter((sbu) => sbu.id !== space.sbuId)
                  .map((sbu) => (
                    <option key={sbu.id} value={sbu.id}>
                      {sbu.name}
                    </option>
                  ))}
              </select>
            </label>
            <Field label="Name there" name="name" defaultValue={space.name} maxLength={100} />
          </ActionForm>
        </Section>
      )}
    </Page>
  );
}
