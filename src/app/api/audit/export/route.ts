import { z } from "zod";

import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { assertSameOrigin } from "@/http/request-origin";
import { createRequestId, errorResponse } from "@/infrastructure/errors/error-response";
import { exportAuditEvents, type AuditScope } from "@/modules/auditing/audit-log";
import { parseAuditFilter } from "@/modules/auditing/audit-rules";

const scopeInput = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("organization") }),
  z.object({ scope: z.literal("sbu"), sbuId: z.uuid() }),
]);

/** The audit log as CSV, with the screen's filters (Phase 17 D4). Sent from the screen's form. */
export async function POST(request: Request) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "export" });
    const form = await request.formData();
    const value = (name: string) => {
      const entry = form.get(name);
      return typeof entry === "string" && entry !== "" ? entry.slice(0, 100) : undefined;
    };
    const input = scopeInput.parse({ scope: value("scope"), sbuId: value("sbuId") });
    const scope: AuditScope = input.scope === "sbu" ? { type: "sbu", sbuId: input.sbuId } : { type: "organization" };
    const parsed = parseAuditFilter(value);
    const filter = scope.type === "sbu" ? { ...parsed, sbuId: undefined } : parsed;
    const { csv } = await exportAuditEvents(getDatabase(), actor, { scope, filter });
    const day = new Date().toISOString().slice(0, 10);
    return new Response(`﻿${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="audit-log-${day}.csv"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
