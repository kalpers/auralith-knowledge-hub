import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { importExportError, MAX_IMPORT_REQUEST_BYTES, uploadsOf } from "@/http/import-export";
import { assertSameOrigin } from "@/http/request-origin";
import { AppError } from "@/infrastructure/errors/app-error";
import { createRequestId } from "@/infrastructure/errors/error-response";
import { importPlace, previewImport } from "@/modules/import-export/imports";

/** What importing these files would make, before anything is stored (D15). */
export async function POST(request: Request) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "import" });
    if (!actor) throw new AppError("unauthenticated");
    if (Number(request.headers.get("content-length") ?? 0) > MAX_IMPORT_REQUEST_BYTES) throw new AppError("too_large");
    const form = await request.formData();
    const place = importPlace.parse({ spaceId: form.get("spaceId"), parentId: form.get("parentId") || null });
    const preview = await previewImport(getDatabase(), actor, { ...place, uploads: await uploadsOf(form) });
    return Response.json(preview, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return importExportError(error, requestId);
  }
}
