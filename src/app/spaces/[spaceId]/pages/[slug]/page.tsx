import Link from "next/link";

import { createPageAction, dismissRequestAction } from "@/app/spaces/[spaceId]/pages/actions";
import { setPageWatchAction } from "@/app/notifications/actions";
import { setFavoriteAction } from "@/app/search/actions";
import { PageLabels } from "@/components/page-labels";
import { ActionForm } from "@/components/action-form";
import { ExportMenu } from "@/components/export-menu";
import { Field, Section } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { PageFiles } from "@/components/page-files";
import { PageComments } from "@/components/page-comments";
import { PageContent } from "@/components/page-content";
import { TemplateField } from "@/components/template-field";
import { VerificationTag } from "@/components/verification-tag";
import { requirePageAccount } from "@/http/current-actor";
import { withAnchors } from "@/modules/comments/anchors";
import {
  loadPage,
  loadPageComments,
  loadPageExtras,
  loadPageFiles,
  loadPageRequests,
  loadPageWatch,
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
  const { spaceId, slug } = await params;
  const result = await loadPage(actor, pageId(spaceId), pageSlug(slug));
  const { page, content, links, people, embeds, files, breadcrumbs, children, copiedFrom, verification } = result;
  const mayEdit = result.permissions.includes("page.edit");
  const requests = page.isOwner ? await loadPageRequests(actor, page.id) : [];
  const watch = await loadPageWatch(actor, page.id);
  const listed = await loadPageFiles(actor, page.id);
  const comments = await loadPageComments(actor, page.id);
  const extras = await loadPageExtras(actor, page.id);
  await markVisited(actor, { pageId: page.id });
  // Open threads on the text, highlighted where the reader may see them.
  const highlighted = comments.threads
    .filter((thread) => thread.place === "attached" && !thread.resolved)
    .map(({ id }) => id);
  const path = `/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`;

  return (
    <Page title={page.title}>
      <nav aria-label="Breadcrumbs">
        <Link href={`/spaces/${page.spaceId}`}>Space</Link>
        {breadcrumbs.map((item) => (
          <span key={item.path}>
            {" / "}
            <Link href={item.path}>{item.title}</Link>
          </span>
        ))}
      </nav>
      <p className="my-2 flex flex-wrap gap-3 underline">
        {mayEdit && <Link href={`${path}/edit`}>Edit</Link>}
        {page.published && <Link href={`${path}/history`}>History</Link>}
        <Link href={`${path}/share`}>Share</Link>
        <Link href={`${path}/organize`}>Move, copy or delete</Link>
        {mayEdit && <Link href={`${path}/drafts`}>Discarded drafts</Link>}
        {mayEdit && <Link href={`${path}/restrictions`}>Restrictions</Link>}
        {mayEdit && page.published && <Link href={`${path}/verify`}>Verify</Link>}
        {page.published && <Link href={`${path}/template`}>Save as template</Link>}
        {mayEdit && <Link href={`/spaces/${page.spaceId}/import?parent=${page.id}`}>Import Markdown below</Link>}
      </p>
      {page.published && result.permissions.includes("page.export") && (
        <ExportMenu pageId={page.id} hasChildren={children.length > 0} />
      )}
      <PageLabels pageId={page.id} labels={extras.labels.labels} mayChange={extras.labels.mayChange} />
      <ActionForm
        action={setFavoriteAction}
        submit={extras.favorite ? "Remove from favorites" : "Add to favorites"}
      >
        <input type="hidden" name="pageId" value={page.id} />
        <input type="hidden" name="on" value={extras.favorite ? "" : "on"} />
      </ActionForm>
      <ActionForm action={setPageWatchAction} submit={watch.watching ? "Stop watching" : "Watch"}>
        <input type="hidden" name="pageId" value={page.id} />
        <input type="hidden" name="watching" value={watch.watching ? "" : "on"} />
        {watch.throughSpace && <p>You watch this page because you watch its space.</p>}
      </ActionForm>
      {verification.state && (
        <p>
          <VerificationTag state={verification.state} />{" "}
          {verification.state === "outdated"
            ? `Marked Outdated by ${verification.by} on ${verification.at?.toISOString().slice(0, 10)}.`
            : `Verified by ${verification.by} on ${verification.at?.toISOString().slice(0, 10)}, valid until ${verification.validUntil} (UTC).`}
          {verification.state === "needs_review" && " The date has passed, so it may no longer be current."}
        </p>
      )}
      {verification.state === "outdated" && verification.reason && (
        <p className="whitespace-pre-wrap">Why: {verification.reason}</p>
      )}
      <p>
        Owner:{" "}
        <Link href={`/people/${page.ownerUserId}`} className="underline">
          {page.owner}
        </Link>
      </p>
      {page.published ? (
        <p>
          Published {page.publishedAt?.toISOString().slice(0, 10)} by {page.publishedBy}.
          {page.hasUnpublishedChanges && " There are unpublished changes."}
        </p>
      ) : (
        <p>Not published. Only people who can edit it see this page.</p>
      )}
      {copiedFrom && (
        <p>
          Copied from{" "}
          <Link href={copiedFrom.path} className="underline">
            {copiedFrom.title}
          </Link>
          .
        </p>
      )}
      {comments.threads.length > 0 && (
        <p>
          <a href="#comments" className="underline">
            {comments.threads.length === 1 ? "1 comment thread" : `${comments.threads.length} comment threads`}
          </a>
        </p>
      )}
      {content && (
        <PageContent
          id="page-text"
          content={withAnchors(content, comments.anchors)}
          links={links}
          people={people}
          embeds={embeds}
          files={files}
          macros={result.macros}
          threads={highlighted}
        />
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
          <ul className="underline">
            {children.map((child) => (
              <li key={child.id}>
                <Link href={`/spaces/${page.spaceId}/pages/${encodeURIComponent(child.slug)}`}>
                  {child.title}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {mayEdit && (
        <Section title="New page below this one">
          <ActionForm action={createPageAction} submit="Create page">
            <input type="hidden" name="spaceId" value={page.spaceId} />
            <input type="hidden" name="parentId" value={page.id} />
            <Field label="Page title" name="title" maxLength={200} />
            <TemplateField options={await loadTemplateChoices(actor, page.spaceId)} />
          </ActionForm>
        </Section>
      )}
      {requests.length > 0 && (
        <Section title="Access requests">
          <ul>
            {requests.map((request) => (
              <li key={request.id}>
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
