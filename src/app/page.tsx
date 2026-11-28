import Link from "next/link";
import type { ReactNode } from "react";

import { dismissNoticeAction } from "@/app/account/actions";
import { ActionForm } from "@/components/action-form";
import { Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { SignOutButton } from "@/components/sign-out-button";
import { TaskList } from "@/components/task-list";
import { VerificationTag } from "@/components/verification-tag";
import { PRODUCT_NAME } from "@/config/product";
import { requirePageAccount } from "@/http/current-actor";
import { loadHomePage, pageText } from "@/http/page-data";
import { noticeText } from "@/modules/auth/account-emails";
import { HOME_ITEMS, HOME_SECTIONS, type HomePage as Item } from "@/modules/home/home";
import type { ListedItem } from "@/modules/search/personal-lists";

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";

/** "See all" goes to the full list, or shows up to 50 here for sections without one. */
function More({ count, href }: { count: number; href: string }) {
  if (count < HOME_ITEMS) return null;
  return (
    <p className="underline">
      <Link href={href}>See all</Link>
    </p>
  );
}

function Pages({ items, empty, detail }: { items: Item[]; empty: string; detail: (item: Item) => ReactNode }) {
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>
          <Link href={item.path} className="underline">
            {item.title}
          </Link>
          <VerificationTag state={item.verification} /> <span className="text-sm">in {item.spaceName}, {detail(item)}</span>
        </li>
      ))}
    </ul>
  );
}

function Listed({ items, empty }: { items: ListedItem[]; empty: string }) {
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <ul>
      {items.map((item) => (
        <li key={`${item.kind}-${item.id}`}>
          <Link href={item.path} className="underline">
            {item.title}
          </Link>{" "}
          <span className="text-sm">{item.kind === "space" ? "Space" : `in ${item.spaceName}`}</span>
        </li>
      ))}
    </ul>
  );
}

/** Everything here lists only what the person can view or edit now (12.1, D11, D12). */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor, account } = await requirePageAccount();
  const asked = pageText((await searchParams).more);
  const more = HOME_SECTIONS.find((section) => section === asked);
  const home = await loadHomePage(actor, more);
  const can = new Set<string>(account.permissions);

  return (
    <Page title={PRODUCT_NAME}>
      <p>
        Signed in as <Link href={`/people/${account.id}`} className="underline">{account.name}</Link>.
      </p>
      {account.notices.length > 0 && (
        <Section title="Security notices">
          {account.notices.map((notice) => (
            <div key={notice.id}>
              <p>
                {notice.createdAt.toISOString().slice(0, 10)}: {noticeText(notice.kind)}
              </p>
              <ActionForm action={dismissNoticeAction} submit="Dismiss">
                <input type="hidden" name="noticeId" value={notice.id} />
              </ActionForm>
            </div>
          ))}
        </Section>
      )}
      <Section title="My tasks">
        <TaskList tasks={home.tasks} empty="No open tasks." />
        <More count={home.tasks.length} href="/tasks" />
      </Section>
      <Section title="Awaiting my review">
        <Pages
          items={home.review}
          empty="No pages of yours are due for review."
          detail={(item) =>
            item.verification === "needs_review" ? `valid until ${item.validUntil}, now needs review` : `valid until ${item.validUntil}`
          }
        />
        {more !== "review" && <More count={home.review.length} href="/?more=review" />}
      </Section>
      <Section title="My drafts">
        <Pages items={home.drafts} empty="No unpublished changes of yours." detail={(item) => `changed ${day(item.at)}`} />
        {more !== "drafts" && <More count={home.drafts.length} href="/?more=drafts" />}
      </Section>
      <Section title="Watched updates">
        <Pages
          items={home.watched}
          empty="Nothing you watch was published in the last 30 days."
          detail={(item) => `published ${day(item.at)} by ${item.by}`}
        />
        {more !== "watched" && <More count={home.watched.length} href="/?more=watched" />}
      </Section>
      <Section title="Recent">
        <Listed items={home.recent} empty="Nothing opened yet." />
        <More count={home.recent.length} href="/recent" />
      </Section>
      <Section title="Favorites">
        <Listed items={home.favorites} empty="No favorites yet." />
        <More count={home.favorites.length} href="/favorites" />
      </Section>
      <nav aria-label="Main" className="mt-8">
        <ul className="my-4 underline">
          <li>
            <Link href="/spaces">Spaces</Link>
          </li>
          <li>
            <Link href="/sbus">SBUs</Link>
          </li>
          <li>
            <Link href="/account">My account</Link>
          </li>
          <li>
            <Link href="/space-requests">Space moves and copies</Link>
          </li>
          {can.has("spaces.manage") && (
            <li>
              <Link href="/admin/spaces">Archived spaces</Link>
            </li>
          )}
          {can.has("users.view") && (
            <li>
              <Link href="/admin/users">Users</Link>
            </li>
          )}
          {can.has("groups.manage") && (
            <li>
              <Link href="/admin/groups">Organization groups</Link>
            </li>
          )}
          {can.has("templates.manage") && (
            <li>
              <Link href="/admin/templates">Organization templates</Link>
            </li>
          )}
          {can.has("organization.manage-settings") && (
            <li>
              <Link href="/admin/settings">Organization settings</Link>
            </li>
          )}
        </ul>
      </nav>
      <SignOutButton />
    </Page>
  );
}
