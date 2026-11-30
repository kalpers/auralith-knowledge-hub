import Link from "next/link";

import { AuthorPicker } from "@/components/author-picker";
import { Excerpt } from "@/components/excerpt";
import { Page } from "@/components/signed-in-page";
import { VerificationTag } from "@/components/verification-tag";
import { requirePageAccount } from "@/http/current-actor";
import { loadSearchPage, optionalId, pageText } from "@/http/page-data";
import {
  DATE_RANGES,
  labelInput,
  MAX_QUERY,
  rangeStart,
  SEARCH_KINDS,
  VERIFICATION_FILTERS,
  type DateRange,
  type SearchKind,
  type VerificationFilter,
} from "@/modules/search/search-rules";
import { formatDay } from "@/components/dates";
import { Empty, Notice, buttonClass } from "@/components/fields";
import { waitText } from "@/http/rate-limits";

type Params = Record<string, string | string[] | undefined>;

const KIND_LABELS: Record<SearchKind, string> = { page: "Pages", comment: "Comments", file: "Files" };
const RANGE_LABELS: Record<DateRange, string> = {
  any: "Any time",
  day: "Past day",
  week: "Past week",
  month: "Past month",
  year: "Past year",
};
const VERIFICATION_FILTER_LABELS: Record<VerificationFilter, string> = {
  verified: "Verified",
  needs_review: "Needs review",
  outdated: "Outdated",
  none: "Not verified",
};

const all = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value ? [value] : []);

/** A day typed as YYYY-MM-DD, at its start in UTC, or nothing. */
function day(value: string | string[] | undefined): Date | undefined {
  const text = pageText(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function read(params: Params) {
  const range = DATE_RANGES.find((value) => value === pageText(params.date)) ?? "any";
  const from = day(params.from);
  const to = day(params.to);
  const since = [rangeStart(range), from].filter((date) => date !== undefined).sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    query: pageText(params.q, MAX_QUERY),
    kinds: all(params.type).filter((kind): kind is SearchKind => (SEARCH_KINDS as readonly string[]).includes(kind)),
    sbuId: optionalId(params.sbu),
    spaceId: optionalId(params.space),
    authorId: optionalId(params.author),
    labels: pageText(params.label, 500)
      .split(/[\s,]+/u)
      .flatMap((name) => {
        const parsed = labelInput.safeParse(name);
        return parsed.success ? [parsed.data] : [];
      })
      .slice(0, 10),
    range,
    from,
    to,
    since,
    // The whole of the last day.
    until: to && new Date(to.getTime() + 24 * 60 * 60 * 1000),
    includeArchived: pageText(params.archived) === "on",
    verification: VERIFICATION_FILTERS.find((value) => value === pageText(params.verified)),
    screen: Math.max(1, Math.min(50, Number.parseInt(pageText(params.screen), 10) || 1)),
  };
}

/** Everyone who can sign in may search. Results show only what they can view (8.1, D3). */
export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { actor } = await requirePageAccount();
  const params = await searchParams;
  const input = read(params);
  const { results, hasMore, options, authorName, limitedFor } = await loadSearchPage(actor, input);
  const screenLink = (screen: number) => {
    const next = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) for (const item of all(value)) next.append(name, item);
    next.set("screen", String(screen));
    return `/search?${next.toString()}`;
  };
  const dayText = (date: Date | undefined) => date?.toISOString().slice(0, 10) ?? "";

  // The filters start open when any is in use.
  const filtered = Boolean(
    input.kinds.length || input.sbuId || input.spaceId || input.authorId || input.labels.length ||
      input.range !== DATE_RANGES[0] || input.from || input.to || input.verification || input.includeArchived,
  );

  return (
    <Page title="Search">
      <form autoComplete="off" method="get" role="search" aria-label="Search with filters">
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-0 flex-1 text-sm font-medium">
            Words to find
            <input autoComplete="off" name="q" defaultValue={input.query} maxLength={MAX_QUERY} className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2 text-base font-normal" />
          </label>
          <button className={buttonClass("primary", "h-[2.6rem]")}>Search</button>
        </div>
        {limitedFor > 0 && (
          <Notice kind="warning">Too many searches in a short time. Try again {waitText(limitedFor)}.</Notice>
        )}
        <p className="mt-1 text-sm text-muted">
          Put a phrase in &quot;quotes&quot;, use <code>or</code> between choices, and <code>-word</code> to leave a word out.
        </p>
        <details open={filtered} className="mt-4 rounded-lg border border-line bg-sidebar">
          <summary className="px-4 py-2 text-sm font-medium">Filters</summary>
          <div className="grid gap-4 border-t border-line p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <fieldset className="sm:col-span-2 lg:col-span-3">
          <legend className="font-medium">Type</legend>
          {SEARCH_KINDS.map((kind) => (
            <label key={kind} className="mr-3">
              <input type="checkbox" name="type" value={kind} defaultChecked={input.kinds.includes(kind)} /> {KIND_LABELS[kind]}
            </label>
          ))}
        </fieldset>
        <label className="block font-medium">
          SBU{" "}
          <select name="sbu" defaultValue={input.sbuId ?? ""} className="mt-1 block w-full rounded-md border border-control bg-canvas px-2 py-1.5">
            <option value="">Any SBU</option>
            {options.sbus.map((sbu) => (
              <option key={sbu.id} value={sbu.id}>
                {sbu.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block font-medium">
          Space{" "}
          <select name="space" defaultValue={input.spaceId ?? ""} className="mt-1 block w-full rounded-md border border-control bg-canvas px-2 py-1.5">
            <option value="">Any space</option>
            {options.spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
                {space.archived ? " (archived)" : ""}
              </option>
            ))}
          </select>
        </label>
        <AuthorPicker chosen={input.authorId && authorName ? { id: input.authorId, name: authorName } : null} />
        <label className="block font-medium">
          Labels, apart by spaces (pages with all of them)
          <input autoComplete="off" name="label" defaultValue={input.labels.join(" ")} maxLength={500} className="mt-1 block w-full rounded-md border border-control bg-canvas px-2 py-1.5" />
        </label>
        <label className="block font-medium">
          Changed{" "}
          <select name="date" defaultValue={input.range} className="mt-1 block w-full rounded-md border border-control bg-canvas px-2 py-1.5">
            {DATE_RANGES.map((range) => (
              <option key={range} value={range}>
                {RANGE_LABELS[range]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-3">
          <label>
            From <input type="date" name="from" defaultValue={dayText(input.from)} className="rounded-md border border-control bg-canvas px-2 py-1" />
          </label>
          <label>
            To <input type="date" name="to" defaultValue={dayText(input.to)} className="rounded-md border border-control bg-canvas px-2 py-1" />
          </label>
        </div>
        <label className="block font-medium">
          Verification{" "}
          <select name="verified" defaultValue={input.verification ?? ""} className="mt-1 block w-full rounded-md border border-control bg-canvas px-2 py-1.5">
            <option value="">Any</option>
            {VERIFICATION_FILTERS.map((value) => (
              <option key={value} value={value}>
                {VERIFICATION_FILTER_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 self-end">
          <input type="checkbox" name="archived" defaultChecked={input.includeArchived} /> Include archived spaces
        </label>
          </div>
        </details>
      </form>

      <section aria-label="Results" className="mt-6">
        {input.query === "" ? (
          <Empty>Type words to find.</Empty>
        ) : results.length === 0 ? (
          <p role="status" className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
            Nothing found that you can view.
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {results.map((result, index) => (
              <li key={`${result.path}-${result.fileName ?? ""}-${index}`} className="rounded-lg border border-line p-4">
                <Link href={result.path} className="font-semibold text-link">
                  {result.kind === "file" ? result.fileName : result.title}
                </Link>
                <VerificationTag state={result.verification} />
                <p className="text-sm text-muted">
                  {result.kind === "page" ? "Page" : result.kind === "comment" ? `Comment on ${result.title}` : `File on ${result.title}`}
                  {" in "}
                  {result.spaceName}
                  {result.archived && " (archived)"}, changed {formatDay(result.changedAt)}
                </p>
                {result.labels.length > 0 && <p className="text-sm text-muted">Labels: {result.labels.join(", ")}</p>}
                <Excerpt parts={result.excerpt} />
              </li>
            ))}
          </ol>
        )}
        <nav aria-label="More results" className="links mt-4 flex gap-4">
          {input.screen > 1 && <Link href={screenLink(input.screen - 1)}>Previous</Link>}
          {hasMore && <Link href={screenLink(input.screen + 1)}>Next</Link>}
        </nav>
      </section>
    </Page>
  );
}
