import Link from "next/link";

import { Comparison } from "@/components/comparison";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadComparisonPage, pageId, pageNumber, pageSlug } from "@/http/page-data";
import { hasMacros } from "@/modules/pages/macro-rules";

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
    <Page title={`Versions ${result.from.number} and ${result.to.number}`}>
      <p className="flex flex-wrap gap-3 underline">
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
        {result.from.publishedAt.toISOString().slice(0, 10)}) to version {result.to.number} (
        {result.to.publishedAt.toISOString().slice(0, 10)}).
      </p>
      {(hasMacros(result.from.content) || hasMacros(result.to.content)) && (
        <p role="note">Macros are compared by their settings. They show current content on the page.</p>
      )}
      <Comparison result={result.comparison} references={result.references} />
    </Page>
  );
}
