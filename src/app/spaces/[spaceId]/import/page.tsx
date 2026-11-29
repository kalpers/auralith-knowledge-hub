import Link from "next/link";

import { ImportForm } from "@/components/import-form";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadImportPage, pageId } from "@/http/page-data";

/** For people who may create pages at the place chosen (Phase 15 D12). Others get "not found". */
export default async function ImportPage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string }>;
  searchParams: Promise<{ parent?: string }>;
}) {
  const { actor } = await requirePageAccount();
  const { parent: parentParam } = await searchParams;
  const place = await loadImportPage(
    actor,
    pageId((await params).spaceId),
    parentParam ? pageId(parentParam) : null,
  );

  return (
    <Page inSpace={await params} title="Import Markdown">
      <nav aria-label="Breadcrumbs">
        <Link href={`/spaces/${place.spaceId}`}>{place.spaceName}</Link>
        {place.parent && (
          <>
            {" / "}
            <Link href={place.parent.path}>{place.parent.title}</Link>
          </>
        )}
      </nav>
      <p className="my-2">
        {place.parent
          ? `The pages go below "${place.parent.title}".`
          : "The pages go at the top level of this space."}{" "}
        You become their owner.
      </p>
      <ImportForm spaceId={place.spaceId} parentId={place.parent?.id ?? null} maxFileMegabytes={place.maxFileMegabytes} />
    </Page>
  );
}
