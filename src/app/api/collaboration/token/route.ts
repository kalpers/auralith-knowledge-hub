import { z } from "zod";

import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { assertSameOrigin } from "@/http/request-origin";
import { createRequestId, errorResponse } from "@/infrastructure/errors/error-response";
import { getLiveToken } from "@/modules/collaboration/live-access";

const input = z.object({ pageId: z.uuid(), schemaVersion: z.int().positive() });

/** A token for one live editing connection. */
export async function POST(request: Request) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "live-token" });
    const body: unknown = await request.json().catch(() => null);
    return Response.json(await getLiveToken(getDatabase(), actor, input.parse(body)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
