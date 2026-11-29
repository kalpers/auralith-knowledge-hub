import Link from "next/link";

import { Comparison } from "@/components/comparison";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadComparisonPage, pageId, pageNumber, pageSlug } from "@/http/page-data";
import { hasMacros } from "@/modules/pages/macro-rules";
import { formatDay } from "@/components/dates";

export default async function ComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const { from, to } = await searchParams;
  const result = await loadComparisonPage(actor, pageId(spaceId), pageSlug(slug), [
    pageNumber(from),
    pageNumber(to),
  ]);
  const { page } = result;
  const history = `${page.path}/history`;

  return (
    <Page inSpace={await params} title={`Versions ${result.from.number} and ${result.to.number}`}>
      <p className="links flex flex-wrap gap-x-4 gap-y-1">
        <Link href={page.path}>{page.title}</Link>
        <Link href={history}>History</Link>
        {[result.from, result.to].map(({ number }) => (
          <Link key={number} href={`${history}/${number}`}>
            Version {number}
          </Link>
        ))}
      </p>
      <p>
        What changed from version {result.from.number} (
        {formatDay(result.from.publishedAt)}) to version {result.to.number} (
        {formatDay(result.to.publishedAt)}).
      </p>
      {(hasMacros(result.from.content) || hasMacros(result.to.content)) && (
        <p role="note">Macros are compared by their settings. They show current content on the page.</p>
      )}
      <Comparison result={result.comparison} references={result.references} />
    </Page>
  );
}
