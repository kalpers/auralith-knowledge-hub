import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { PageContent } from "@/components/page-content";
import { RestoreVersion } from "@/components/restore-version";
import { requirePageAccount } from "@/http/current-actor";
import { loadVersionPage, pageId, pageNumber, pageSlug } from "@/http/page-data";
import { formatDay } from "@/components/dates";

export default async function VersionPage({
  params,
}: {
  params: Promise<{ spaceId: string; slug: string; number: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug, number } = await params;
  const result = await loadVersionPage(
    actor,
    pageId(spaceId),
    pageSlug(slug),
    pageNumber(number),
  );
  const { page, version } = result;
  const history = `${page.path}/history`;

  return (
    <Page inSpace={await params} title={version.title}>
      <p className="links flex flex-wrap gap-x-4 gap-y-1">
        <Link href={page.path}>Page</Link>
        <Link href={history}>History</Link>
        {version.previous && (
          <Link href={`${history}/compare?from=${version.previous}&to=${version.number}`}>
            Compare with version {version.previous}
          </Link>
        )}
        {!version.current && (
          <Link href={`${history}/compare?from=${version.number}&to=${page.currentVersion}`}>
            Compare with the current version
          </Link>
        )}
      </p>
      <p role="note" className="my-2 rounded-lg border border-line p-4">
        {version.current
          ? `This is version ${version.number}, the current one.`
          : `This is version ${version.number}. It is not the current one.`}
      </p>
      <p>
        Published {formatDay(version.publishedAt)} by {version.publishedBy}.
        Contributors: {version.contributors.join(", ")}.
        {version.restoredFrom && ` Restored from version ${version.restoredFrom}.`}
      </p>
      {version.note && <p className="whitespace-pre-wrap">{version.note}</p>}
      {page.mayRestore && !version.current && (
        <RestoreVersion pageId={page.id} number={version.number} />
      )}
      {(result.references.macros?.length ?? 0) > 0 && (
        <p role="note">Macros show current content, not what they showed when this version was published.</p>
      )}
      <PageContent content={result.content} {...result.references} />
    </Page>
  );
}
