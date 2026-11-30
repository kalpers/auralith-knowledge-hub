import Link from "next/link";

import {
  removeRestrictionAction,
  setRestrictionAction,
} from "@/app/spaces/[spaceId]/pages/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { AuditLinks } from "@/components/audit-links";
import { Page } from "@/components/signed-in-page";
import { PeopleSearch } from "@/components/people-search";
import { requirePageAccount } from "@/http/current-actor";
import { loadRestrictionsPage, pageId, pageSlug, pageText } from "@/http/page-data";

export default async function RestrictionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<{ find?: string | string[] }>;
}) {
  const { actor, account } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const find = pageText((await searchParams).find);
  const data = await loadRestrictionsPage(actor, pageId(spaceId), pageSlug(slug), find);
  const { page, restrictions, availableGroups, people, version } = data;

  const form = (kind: "view" | "edit", title: string, help: string) => {
    const own = restrictions.find((item) => item.kind === kind && item.source === "own");
    const choices = new Map<string, { name: string; checked: boolean }>();
    for (const member of own?.members ?? []) {
      const key = member.userId ? `user:${member.userId}` : `group:${member.groupId}`;
      choices.set(key, { name: member.name, checked: true });
    }
    const offer = (key: string, name: string, checked = false) => {
      if (!choices.has(key)) choices.set(key, { name, checked });
    };
    offer(`user:${account.id}`, `${account.name} (you)`, !own);
    for (const person of people) offer(`user:${person.id}`, `${person.name} (${person.email})`);
    for (const group of availableGroups) offer(`group:${group.id}`, `${group.name} (group)`);

    return (
      <Section title={title}>
        <p>{help}</p>
        <ActionForm
          action={setRestrictionAction}
          submit={kind === "view" ? "Restrict viewing" : "Restrict editing"}
        >
          <input type="hidden" name="pageId" value={page.id} />
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="version" value={version} />
          <fieldset>
            <legend className="sr-only">{title}</legend>
            {[...choices].map(([key, choice]) => (
              // Keyed by state, so saved choices replace the form's first ones.
              <label key={`${key}-${choice.checked}`} className="block">
                <input type="checkbox" name="member" value={key} defaultChecked={choice.checked} />{" "}
                {choice.name}
              </label>
            ))}
          </fieldset>
        </ActionForm>
        {own && (
          <ActionForm action={removeRestrictionAction} submit={`Remove ${kind} restriction`}>
            <input type="hidden" name="restrictionId" value={own.id} />
          </ActionForm>
        )}
      </Section>
    );
  };
  const kept = restrictions.filter((item) => item.source === "kept");

  return (
    <Page inSpace={await params} title={`Restrictions: ${page.title}`}>
      <Link href={`/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`}>
        {page.title}
      </Link>
      <AuditLinks actor={actor} spaceId={page.spaceId} targetId={page.id} />
      <p>Restrictions never give access to someone who can&apos;t open the space.</p>
      <PeopleSearch query={find} />
      {form("view", "Who can view", "Applies to this page and every page below it.")}
      {form("edit", "Who can edit", "Applies to this page only.")}
      {kept.length > 0 && (
        <Section title="Kept view restrictions">
          <p>From a deleted parent or a copied page. A person must be in each one.</p>
          <ul>
            {kept.map((item) => (
              <li key={item.id}>
                {item.members.map((member) => member.name).join(", ") || "No one"}
                <ActionForm action={removeRestrictionAction} submit="Remove kept restriction">
                  <input type="hidden" name="restrictionId" value={item.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Page>
  );
}
