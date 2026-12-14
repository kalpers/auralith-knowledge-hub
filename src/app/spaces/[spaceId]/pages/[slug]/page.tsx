import {
  Bell,
  ChevronRight,
  Copy,
  Ellipsis,
  FileClock,
  FileInput,
  History,
  LayoutTemplate,
  Lock,
  Pencil,
  Plus,
  Share2,
  ShieldCheck,
  Star,
} from "lucide-react";
import Link from "next/link";

import { createPageAction, dismissRequestAction } from "@/app/spaces/[spaceId]/pages/actions";
import { setPageWatchAction } from "@/app/notifications/actions";
import { setFavoriteAction } from "@/app/search/actions";
import { PageLabels } from "@/components/page-labels";
import { ActionForm } from "@/components/action-form";
import { DateText } from "@/components/dates";
import { ExportMenu } from "@/components/export-menu";
import { Field, LinkButton, Notice, Section, buttonClass } from "@/components/fields";
import { Menu } from "@/components/menu";
import { menuItemClass } from "@/components/menu-styles";
import { Page } from "@/components/signed-in-page";
import { PageFiles } from "@/components/page-files";
import { PageComments } from "@/components/page-comments";
import { PageContent } from "@/components/page-content";
import { TemplateField } from "@/components/template-field";
import { VerificationTag } from "@/components/verification-tag";
import { requirePageAccount } from "@/http/current-actor";
import { loadShell } from "@/http/shell";
import { withAnchors } from "@/modules/comments/anchors";
import {
  loadPage,
  loadPageComments,
  loadPageExtras,
  loadPageFiles,
  loadPageRequests,
  loadPageWatch,
  loadSpaceSidebar,
  loadTemplateChoices,
  markVisited,
  pageId,
  pageSlug,
} from "@/http/page-data";

export default async function PagePage({
  params,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
}) {
  const { actor } = await requirePageAccount();
  // The top bar's counts load beside the page's own data (Phase 18 D11).
  // Any failure shows when the top bar awaits it.
  loadShell().catch(() => undefined);
  const { spaceId, slug } = await params;
  const result = await loadPage(actor, pageId(spaceId), pageSlug(slug));
  const { page, content, links, people, embeds, files, icons, breadcrumbs, children, copiedFrom, verification } = result;
  const mayEdit = result.permissions.includes("page.edit");
  // Independent of each other, so loaded at the same time; each checks access itself (Phase 18 D11).
  const [requests, watch, listed, comments, extras, sidebar] = await Promise.all([
    page.isOwner ? loadPageRequests(actor, page.id) : [],
    loadPageWatch(actor, page.id),
    loadPageFiles(actor, page.id),
    loadPageComments(actor, page.id),
    loadPageExtras(actor, page.id),
    // The page's own load has the space's tree for this person already.
    loadSpaceSidebar(actor, page.spaceId, result.tree),
  ]);
  await markVisited(actor, { pageId: page.id });
  // Open threads on the text, highlighted where the reader may see them.
  const highlighted = comments.threads
    .filter((thread) => thread.place === "attached" && !thread.resolved)
    .map(({ id }) => id);
  const path = `/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`;

  // Every action keeps the condition it had; only where it shows changed (Phase 16, D8).
  const more = [
    page.published && { href: `${path}/history`, label: "History", Icon: History },
    { href: `${path}/organize`, label: "Move, copy or delete", Icon: Copy },
    mayEdit && { href: `${path}/restrictions`, label: "Restrictions", Icon: Lock },
    mayEdit && page.published && { href: `${path}/verify`, label: "Verify", Icon: ShieldCheck },
    page.published && { href: `${path}/template`, label: "Save as template", Icon: LayoutTemplate },
    mayEdit && { href: `/spaces/${page.spaceId}/import?parent=${page.id}`, label: "Import Markdown below", Icon: FileInput },
    mayEdit && { href: `${path}/drafts`, label: "Discarded drafts", Icon: FileClock },
  ].filter((item) => item !== false);

  const actions = (
    <div className="flex flex-wrap items-center gap-1.5">
      {mayEdit && (
        <LinkButton href={`${path}/edit`} kind="primary">
          <Pencil aria-hidden size={15} /> Edit
        </LinkButton>
      )}
      {mayEdit && (
        <a href="#new-page" className={buttonClass("secondary")} title="New page below this one">
          <Plus aria-hidden size={16} />
          <span className="sr-only sm:not-sr-only">Create</span>
        </a>
      )}
      <LinkButton href={`${path}/share`} kind="secondary">
        <Share2 aria-hidden size={15} />
        <span className="sr-only sm:not-sr-only">Share</span>
      </LinkButton>
      <ActionForm
        action={setPageWatchAction}
        submit={watch.watching ? "Stop watching" : "Watch"}
        inline
        iconOnly
        kind="secondary"
        icon={<Bell aria-hidden size={16} className={watch.watching ? "fill-accent text-accent" : ""} />}
      >
        <input type="hidden" name="pageId" value={page.id} />
        <input type="hidden" name="watching" value={watch.watching ? "" : "on"} />
      </ActionForm>
      <ActionForm
        action={setFavoriteAction}
        submit={extras.favorite ? "Remove from favorites" : "Add to favorites"}
        inline
        iconOnly
        kind="secondary"
        icon={
          <Star
            aria-hidden
            size={16}
            className={extras.favorite ? "fill-warning text-warning" : ""}
          />
        }
      >
        <input type="hidden" name="pageId" value={page.id} />
        <input type="hidden" name="on" value={extras.favorite ? "" : "on"} />
      </ActionForm>
      {page.published && result.permissions.includes("page.export") && (
        <ExportMenu pageId={page.id} hasChildren={children.length > 0} />
      )}
      <Menu label="More actions" button={<Ellipsis aria-hidden size={18} />} buttonClassName={buttonClass("secondary", "px-2.5")}>
        {more.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className={menuItemClass}>
            <Icon aria-hidden size={16} className="text-muted" /> {label}
          </Link>
        ))}
      </Menu>
    </div>
  );

  return (
    <Page
      title={page.title}
      space={sidebar}
      currentPageId={page.id}
      width="reading"
      before={
        <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Breadcrumbs" className="min-w-0 text-sm text-muted">
            <ol className="flex flex-wrap items-center gap-1">
              <li>
                <Link href={`/spaces/${page.spaceId}`} className="hover:text-fg hover:underline">
                  {sidebar.space.name}
                </Link>
              </li>
              {breadcrumbs.map((item) => (
                <li key={item.path} className="flex items-center gap-1">
                  <ChevronRight aria-hidden size={14} />
                  <Link href={item.path} className="hover:text-fg hover:underline">
                    {item.title}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
          {actions}
        </div>
      }
    >
      <div className="-mt-3 mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted">
        <span>
          Owner{" "}
          <Link href={`/people/${page.ownerUserId}`} className="font-medium text-fg hover:underline">
            {page.owner}
          </Link>
        </span>
        {page.published && (
          <>
            <span aria-hidden>·</span>
            <span>
              Published <DateText value={page.publishedAt} /> by {page.publishedBy}
            </span>
          </>
        )}
        {comments.threads.length > 0 && (
          <>
            <span aria-hidden>·</span>
            <a href="#comments" className="hover:text-fg hover:underline">
              {comments.threads.length === 1 ? "1 comment thread" : `${comments.threads.length} comment threads`}
            </a>
          </>
        )}
        <VerificationTag state={verification.state} />
      </div>
      {watch.throughSpace && <p className="text-sm text-muted">You watch this page because you watch its space.</p>}
      {!page.published && <Notice kind="warning">Not published. Only people who can edit it see this page.</Notice>}
      {page.published && page.hasUnpublishedChanges && (
        <Notice kind="info">There are unpublished changes.</Notice>
      )}
      {verification.state && (
        <Notice kind={verification.state === "verified" ? "success" : verification.state === "outdated" ? "danger" : "warning"}>
          <p>
            {verification.state === "outdated" ? (
              <>
                Marked Outdated by {verification.by} on <DateText value={verification.at} />.
              </>
            ) : (
              <>
                Verified by {verification.by} on <DateText value={verification.at} />, valid until{" "}
                <DateText value={verification.validUntil} /> (UTC).
              </>
            )}
            {verification.state === "needs_review" && " The date has passed, so it may no longer be current."}
          </p>
          {verification.state === "outdated" && verification.reason && (
            <p className="mt-1 whitespace-pre-wrap">Why: {verification.reason}</p>
          )}
        </Notice>
      )}
      {copiedFrom && (
        <p className="text-sm text-muted">
          Copied from{" "}
          <Link href={copiedFrom.path} className="text-link">
            {copiedFrom.title}
          </Link>
          .
        </p>
      )}
      <PageLabels pageId={page.id} labels={extras.labels.labels} mayChange={extras.labels.mayChange} />
      {content && (
        <div className="mt-6">
          <PageContent
            id="page-text"
            content={withAnchors(content, comments.anchors)}
            links={links}
            people={people}
            embeds={embeds}
            files={files}
            icons={icons}
            macros={result.macros}
            threads={highlighted}
          />
        </div>
      )}
      <PageFiles
        pageId={page.id}
        files={listed.files}
        maxFileMegabytes={listed.maxFileMegabytes}
        mayEdit={mayEdit}
        mayDelete={result.permissions.includes("page.delete")}
      />
      <PageComments listing={comments} articleId="page-text" mayEdit={mayEdit} />
      {children.length > 0 && (
        <Section title="Pages below">
          <ul className="grid gap-2 sm:grid-cols-2">
            {children.map((child) => (
              <li key={child.id}>
                <Link
                  href={`/spaces/${page.spaceId}/pages/${encodeURIComponent(child.slug)}`}
                  className="block rounded-md border border-line px-3 py-2 font-medium hover:border-accent hover:bg-hover"
                >
                  {child.title}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {mayEdit && (
        <div className="no-print">
          <Section title="New page below this one" id="new-page">
            <ActionForm action={createPageAction} submit="Create page" kind="primary">
              <input type="hidden" name="spaceId" value={page.spaceId} />
              <input type="hidden" name="parentId" value={page.id} />
              <Field label="Page title" name="title" maxLength={200} />
              <TemplateField options={await loadTemplateChoices(actor, page.spaceId)} />
            </ActionForm>
          </Section>
        </div>
      )}
      {requests.length > 0 && (
        <Section title="Access requests">
          <ul className="divide-y divide-line">
            {requests.map((request) => (
              <li key={request.id} className="py-2">
                {request.requester} ({request.requesterEmail})
                {request.askedBy && `, asked for by ${request.askedBy}`}
                {request.note && `: ${request.note}`}
                <ActionForm action={dismissRequestAction} submit="Dismiss">
                  <input type="hidden" name="requestId" value={request.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Page>
  );
}
