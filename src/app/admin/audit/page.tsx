import { AuditLog } from "@/components/audit-log";
import { Page } from "@/components/signed-in-page";
import { requirePageAccount } from "@/http/current-actor";
import { loadAuditPage } from "@/http/page-data";

type Params = Record<string, string | string[] | undefined>;

/** Every event in the organization, for organization admins (13.7, Phase 17 D1). */
export default async function AuditPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { actor } = await requirePageAccount();
  const { listing, filter, sbus, names } = await loadAuditPage(actor, { type: "organization" }, await searchParams);

  return (
    <Page title="Audit log">
      <p>
        Who did what, and when. Page content is never recorded, and titles of pages you can&apos;t open are
        hidden. Events can&apos;t be changed or removed.
      </p>
      <AuditLog
        base="/admin/audit"
        listing={listing}
        filter={filter}
        sbus={sbus}
        names={names}
        exportScope={{ scope: "organization" }}
      />
    </Page>
  );
}
