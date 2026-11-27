import Link from "next/link";

import { Button } from "@/components/fields";
import { Page } from "@/components/signed-in-page";
import { VerificationTag } from "@/components/verification-tag";
import { requirePageAccount } from "@/http/current-actor";
import { loadHistoryPage, optionalNumber, pageId, pageSlug } from "@/http/page-data";
import { REMOVAL_REASON_LABELS } from "@/modules/versions/removal-reasons";

const day = (date: Date) => date.toISOString().slice(0, 16).replace("T", " ");

export default async function HistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string; slug: string }>;
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const { actor } = await requirePageAccount();
  const { spaceId, slug } = await params;
  const before = optionalNumber((await searchParams).before);
  const result = await loadHistoryPage(actor, pageId(spaceId), pageSlug(slug), before);
  const { page, versions, mayRemove, olderThan } = result;
  const history = `${page.path}/history`;
  const kept = versions.filter((version) => !version.removed);

  return (
    <Page title="History">
      <p>
        <Link href={page.path} className="underline">
          {page.title}
        </Link>
        <VerificationTag state={page.verification} />
      </p>
      {versions.length === 0 && <p>Nothing here has been published.</p>}
      <form method="get" action={`${history}/compare`}>
        <ul>
          {versions.map((version) => (
            <li
              key={version.number}
              aria-label={`Version ${version.number}`}
              className="my-3 border p-2"
            >
              {version.removed ? (
                <>
                  <strong>Version {version.number}</strong>: Removed {day(version.removedAt)} UTC by{" "}
                  {version.removedBy}. Published {day(version.publishedAt)} UTC by{" "}
                  {version.publishedBy}.
                  {version.why && (
                    <p>
                      Reason: {REMOVAL_REASON_LABELS[version.why.reason]}.
                      {version.why.note && ` ${version.why.note}`}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <Link href={`${history}/${version.number}`} className="font-bold underline">
                    Version {version.number}
                  </Link>
                  {version.number === page.currentVersion && " (current)"}: {version.title}.
                  Published {day(version.publishedAt)} UTC by{" "}
                  <Link href={`/people/${version.publishedById}`} className="underline">
                    {version.publishedBy}
                  </Link>
                  . Contributors:{" "}
                  {version.contributors.join(", ")}.
                  {version.restoredFrom && ` Restored from version ${version.restoredFrom}.`}
                  {version.note && <p className="whitespace-pre-wrap">{version.note}</p>}
                  <p className="flex flex-wrap gap-4">
                    <label>
                      <input
                        type="radio"
                        name="from"
                        value={version.number}
                        defaultChecked={version === kept[1]}
                        aria-label={`Compare from version ${version.number}`}
                      />{" "}
                      From
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="to"
                        value={version.number}
                        defaultChecked={version === kept[0]}
                        aria-label={`Compare to version ${version.number}`}
                      />{" "}
                      To
                    </label>
                    {mayRemove && version.number !== page.currentVersion && (
                      <label>
                        <input
                          type="checkbox"
                          name="number"
                          value={version.number}
                          aria-label={`Remove version ${version.number}`}
                        />{" "}
                        Remove
                      </label>
                    )}
                  </p>
                </>
              )}
            </li>
          ))}
        </ul>
        {kept.length > 1 && (
          <p className="flex gap-2">
            <Button>Compare</Button>
            {mayRemove && <Button formAction={`${history}/remove`}>Remove chosen versions</Button>}
          </p>
        )}
      </form>
      {olderThan !== undefined && (
        <Link href={`${history}?before=${olderThan}`} className="underline">
          Older versions
        </Link>
      )}
    </Page>
  );
}
