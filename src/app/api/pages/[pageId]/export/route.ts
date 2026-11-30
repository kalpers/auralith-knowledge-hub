import { Readable } from "node:stream";

import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { importExportError } from "@/http/import-export";
import { assertSameOrigin } from "@/http/request-origin";
import { createRequestId } from "@/infrastructure/errors/error-response";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { dispositionName } from "@/modules/files/file-rules";
import { exportInput, exportPages } from "@/modules/import-export/exports";

/** A page, or a page and the pages below it, as PDF or Markdown (14.1). Settings are the JSON body. */
export async function POST(request: Request, { params }: { params: Promise<{ pageId: string }> }) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "export" });
    const input = exportInput.parse({ ...(await request.json().catch(() => ({}))), pageId: (await params).pageId });
    const result = await exportPages(getDatabase(), getFileStorage(), actor, input);
    return new Response(Readable.toWeb(Readable.from(result.body)) as ReadableStream, {
      headers: {
        "Content-Type": result.contentType,
        "Content-Disposition": `attachment; ${dispositionName(result.name)}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return importExportError(error, requestId);
  }
}
