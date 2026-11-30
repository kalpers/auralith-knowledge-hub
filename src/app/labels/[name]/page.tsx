import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadLabelPage, optionalId, pageSlug, pageText } from "@/http/page-data";

/** The pages with a label that the person can view (D16). */
export default async function LabelPage({
  params,
  searchParams,
}: {
  params: Promise<{ name: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requirePageAccount();
  const name = pageSlug((await params).name);
  const query = await searchParams;
  const sbuId = optionalId(query.sbu);
  const spaceId = optionalId(query.space);
  const offset = Math.max(0, Math.min(10_000, Number.parseInt(pageText(query.offset), 10) || 0));
  const listed = await loadLabelPage(actor, { name, sbuId, spaceId, offset });
  const more = new URLSearchParams({ ...(sbuId && { sbu: sbuId }), ...(spaceId && { space: spaceId }), offset: String(offset + 50) });

  return (
    <Page title={`Label: ${listed.name}`}>
      <form autoComplete="off" method="get" className="flex flex-wrap items-end gap-3">
        <label>
          SBU{" "}
          <select name="sbu" defaultValue={sbuId ?? ""} className="rounded-md border border-control bg-canvas px-2 py-1">
            <option value="">Any SBU</option>
            {listed.options.sbus.map((sbu) => (
              <option key={sbu.id} value={sbu.id}>
                {sbu.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Space{" "}
          <select name="space" defaultValue={spaceId ?? ""} className="rounded-md border border-control bg-canvas px-2 py-1">
            <option value="">Any space</option>
            {listed.options.spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </select>
        </label>
        <button className="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50">Show</button>
      </form>
      {listed.pages.length === 0 ? (
        <p className="mt-4">No pages you can view have this label.</p>
      ) : (
        <ul aria-label="Pages with this label" className="mt-4 flex flex-col gap-2">
          {listed.pages.map((page) => (
            <li key={page.id}>
              <Link href={page.path} className="text-link">
                {page.title}
              </Link>{" "}
              <span className="text-sm">
                in {page.spaceName}
                {page.archived && " (archived)"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {listed.hasMore && (
        <Link href={`/labels/${encodeURIComponent(listed.name)}?${more.toString()}`} className="mt-4 block text-link">
          More pages
        </Link>
      )}
    </Page>
  );
}
