import Link from "next/link";

import { AuditLog } from "@/components/audit-log";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadAuditPage, loadSbuPage, pageId } from "@/http/page-data";

type Params = Record<string, string | string[] | undefined>;

/** One SBU's events, for its admins (13.7, Phase 17 D1). */
export default async function SbuAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ sbuId: string }>;
  searchParams: Promise<Params>;
}) {
  const { actor } = await requirePageAccount();
  const sbuId = pageId((await params).sbuId);
  const { listing, filter, names } = await loadAuditPage(actor, { type: "sbu", sbuId }, await searchParams);
  const { sbu } = await loadSbuPage(actor, sbuId);

  return (
    <Page title={`Audit log: ${sbu.name}`}>
      <Link href={`/sbus/${sbuId}`}>{sbu.name}</Link>
      <p>
        What happened in this SBU, its spaces and its groups. Page content is never recorded, and titles of
        pages you can&apos;t open are hidden. Events can&apos;t be changed or removed.
      </p>
      <AuditLog
        base={`/sbus/${sbuId}/audit`}
        listing={listing}
        filter={filter}
        names={names}
        exportScope={{ scope: "sbu", sbuId }}
      />
    </Page>
  );
}
