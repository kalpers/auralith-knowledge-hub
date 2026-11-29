import { Clock, FileText, Folder, Star } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { dismissNoticeAction } from "@/app/account/actions";
import { ActionForm } from "@/components/action-form";
import { formatDay } from "@/components/dates";
import { Empty, Notice } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { TaskList } from "@/components/task-list";
import { VerificationTag } from "@/components/verification-tag";
import { requirePageAccount } from "@/http/current-actor";
import { loadHomePage, pageText } from "@/http/page-data";
import { noticeText } from "@/modules/auth/account-emails";
import { HOME_ITEMS, HOME_SECTIONS, type HomePage as Item } from "@/modules/home/home";
import type { ListedItem } from "@/modules/search/personal-lists";

/** "See all" goes to the full list, or shows up to 50 here for sections without one. */
function More({ count, href }: { count: number; href: string }) {
  if (count < HOME_ITEMS) return null;
  return (
    <p className="mt-2 text-sm">
      <Link href={href} className="text-link">
        See all
      </Link>
    </p>
  );
}

/** A section of the home screen, as a card (Phase 16, D9). */
function Card({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-raised p-5" aria-labelledby={`home-${title}`}>
      <h2 id={`home-${title}`} className="mb-3 flex items-center gap-2 text-base font-semibold">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

function Pages({ items, empty, detail }: { items: Item[]; empty: string; detail: (item: Item) => ReactNode }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="-mx-2">
      {items.map((item) => (
        <li key={item.id} className="rounded-md px-2 py-1.5 hover:bg-hover">
          <Link href={item.path} className="font-medium hover:underline">
            {item.title}
          </Link>
          <VerificationTag state={item.verification} />
          <span className="block text-sm text-muted">
            in {item.spaceName}, {detail(item)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Listed({ items, empty }: { items: ListedItem[]; empty: string }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="-mx-2">
      {items.map((item) => (
        <li key={`${item.kind}-${item.id}`}>
          <Link href={item.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
            {item.kind === "space" ? (
              <Folder aria-hidden size={15} className="shrink-0 text-muted" />
            ) : (
              <FileText aria-hidden size={15} className="shrink-0 text-muted" />
            )}
            <span className="min-w-0 flex-1 truncate">{item.title}</span>
            <span className="shrink-0 text-xs text-muted">{item.kind === "space" ? "Space" : `in ${item.spaceName}`}</span>
          </Link>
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

  return (
    <Page title={`Welcome, ${account.name}`} width="wide">
      <p className="-mt-4 mb-6 text-sm text-muted">
        Signed in as{" "}
        <Link href={`/people/${account.id}`} className="text-link">
          {account.name}
        </Link>
        .
      </p>
      {account.notices.length > 0 && (
        <section aria-labelledby="security-notices" className="mb-6">
          <h2 id="security-notices" className="sr-only">
            Security notices
          </h2>
          {account.notices.map((notice) => (
            <Notice key={notice.id} kind="warning">
              <p>
                {formatDay(notice.createdAt)}: {noticeText(notice.kind)}
              </p>
              <ActionForm action={dismissNoticeAction} submit="Dismiss">
                <input type="hidden" name="noticeId" value={notice.id} />
              </ActionForm>
            </Notice>
          ))}
        </section>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Card title="My tasks">
            <TaskList tasks={home.tasks} empty="No open tasks." />
            <More count={home.tasks.length} href="/tasks" />
          </Card>
          <Card title="Awaiting my review">
            <Pages
              items={home.review}
              empty="No pages of yours are due for review."
              detail={(item) =>
                item.verification === "needs_review"
                  ? `valid until ${formatDay(item.validUntil)}, now needs review`
                  : `valid until ${formatDay(item.validUntil)}`
              }
            />
            {more !== "review" && <More count={home.review.length} href="/?more=review" />}
          </Card>
          <Card title="My drafts">
            <Pages items={home.drafts} empty="No unpublished changes of yours." detail={(item) => `changed ${formatDay(item.at)}`} />
            {more !== "drafts" && <More count={home.drafts.length} href="/?more=drafts" />}
          </Card>
          <Card title="Watched updates">
            <Pages
              items={home.watched}
              empty="Nothing you watch was published in the last 30 days."
              detail={(item) => `published ${formatDay(item.at)} by ${item.by}`}
            />
            {more !== "watched" && <More count={home.watched.length} href="/?more=watched" />}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Recent" icon={<Clock aria-hidden size={16} className="text-muted" />}>
            <Listed items={home.recent} empty="Nothing opened yet." />
            <More count={home.recent.length} href="/recent" />
          </Card>
          <Card title="Favorites" icon={<Star aria-hidden size={16} className="text-muted" />}>
            <Listed items={home.favorites} empty="No favorites yet." />
            <More count={home.favorites.length} href="/favorites" />
          </Card>
        </div>
      </div>
    </Page>
  );
}
