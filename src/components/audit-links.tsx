import Link from "next/link";

import { loadAuditAccess } from "@/http/page-data";
import type { Actor } from "@/modules/permissions/authorize";

/**
 * Links into the audit log filtered to one person or item, shown only to people who may read
 * that log (Phase 17 D3). Organization admins get the whole log; SBU admins their SBU's.
 */
export async function AuditLinks({
  actor,
  sbuId,
  spaceId,
  targetId,
  byPerson = false,
}: {
  actor: Actor;
  sbuId?: string | null;
  /** Instead of sbuId, where the screen knows only the space. */
  spaceId?: string;
  targetId: string;
  byPerson?: boolean;
}) {
  const access = await loadAuditAccess(actor, spaceId);
  const sbu = sbuId ?? access.spaceSbuId;
  const base = access.organization
    ? "/admin/audit"
    : sbu && access.sbuIds.includes(sbu)
      ? `/sbus/${sbu}/audit`
      : undefined;
  if (!base) return null;
  return (
    <p className="text-link flex flex-wrap gap-x-4">
      <Link href={`${base}?target=${targetId}`}>Audit log about {byPerson ? "this person" : "this"}</Link>
      {byPerson && <Link href={`${base}?actor=${targetId}`}>Audit log of what they did</Link>}
    </p>
  );
}
