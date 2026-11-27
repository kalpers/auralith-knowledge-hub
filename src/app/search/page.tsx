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
  const { results, hasMore, options, authorName } = await loadSearchPage(actor, input);
  const screenLink = (screen: number) => {
    const next = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) for (const item of all(value)) next.append(name, item);
    next.set("screen", String(screen));
    return `/search?${next.toString()}`;
  };
  const dayText = (date: Date | undefined) => date?.toISOString().slice(0, 10) ?? "";

  return (
    <Page title="Search">
      <form method="get" role="search" aria-label="Search with filters" className="flex flex-col items-start gap-3">
        <label className="block w-full max-w-sm">
          Words to find
          <input name="q" defaultValue={input.query} maxLength={MAX_QUERY} className="mt-1 block w-full border p-2" />
        </label>
        <p className="text-sm">
          Put a phrase in &quot;quotes&quot;, use <code>or</code> between choices, and <code>-word</code> to leave a word out.
        </p>
        <fieldset className="border p-2">
          <legend>Type</legend>
          {SEARCH_KINDS.map((kind) => (
            <label key={kind} className="mr-3">
              <input type="checkbox" name="type" value={kind} defaultChecked={input.kinds.includes(kind)} /> {KIND_LABELS[kind]}
            </label>
          ))}
        </fieldset>
        <label>
          SBU{" "}
          <select name="sbu" defaultValue={input.sbuId ?? ""} className="border p-1">
            <option value="">Any SBU</option>
            {options.sbus.map((sbu) => (
              <option key={sbu.id} value={sbu.id}>
                {sbu.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Space{" "}
          <select name="space" defaultValue={input.spaceId ?? ""} className="border p-1">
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
        <label className="block w-full max-w-sm">
          Labels, apart by spaces (pages with all of them)
          <input name="label" defaultValue={input.labels.join(" ")} maxLength={500} className="mt-1 block w-full border p-2" />
        </label>
        <label>
          Changed{" "}
          <select name="date" defaultValue={input.range} className="border p-1">
            {DATE_RANGES.map((range) => (
              <option key={range} value={range}>
                {RANGE_LABELS[range]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-3">
          <label>
            From <input type="date" name="from" defaultValue={dayText(input.from)} className="border p-1" />
          </label>
          <label>
            To <input type="date" name="to" defaultValue={dayText(input.to)} className="border p-1" />
          </label>
        </div>
        <label>
          Verification{" "}
          <select name="verified" defaultValue={input.verification ?? ""} className="border p-1">
            <option value="">Any</option>
            {VERIFICATION_FILTERS.map((value) => (
              <option key={value} value={value}>
                {VERIFICATION_FILTER_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" name="archived" defaultChecked={input.includeArchived} /> Include archived spaces
        </label>
        <button className="border px-4 py-2">Search</button>
      </form>

      <section aria-label="Results" className="mt-6">
        {input.query === "" ? (
          <p>Type words to find.</p>
        ) : results.length === 0 ? (
          <p role="status">Nothing found that you can view.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {results.map((result, index) => (
              <li key={`${result.path}-${result.fileName ?? ""}-${index}`}>
                <Link href={result.path} className="font-semibold underline">
                  {result.kind === "file" ? result.fileName : result.title}
                </Link>
                <VerificationTag state={result.verification} />
                <p className="text-sm">
                  {result.kind === "page" ? "Page" : result.kind === "comment" ? `Comment on ${result.title}` : `File on ${result.title}`}
                  {" in "}
                  {result.spaceName}
                  {result.archived && " (archived)"}, changed {result.changedAt.toISOString().slice(0, 10)}
                </p>
                {result.labels.length > 0 && <p className="text-sm">Labels: {result.labels.join(", ")}</p>}
                <Excerpt parts={result.excerpt} />
              </li>
            ))}
          </ol>
        )}
        <nav aria-label="More results" className="mt-4 flex gap-4 underline">
          {input.screen > 1 && <Link href={screenLink(input.screen - 1)}>Previous</Link>}
          {hasMore && <Link href={screenLink(input.screen + 1)}>Next</Link>}
        </nav>
      </section>
    </Page>
  );
}
