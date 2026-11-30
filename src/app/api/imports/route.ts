import { z } from "zod";

import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { importExportError, MAX_IMPORT_REQUEST_BYTES, uploadsOf } from "@/http/import-export";
import { assertSameOrigin } from "@/http/request-origin";
import { AppError } from "@/infrastructure/errors/app-error";
import { createRequestId } from "@/infrastructure/errors/error-response";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { getScanner } from "@/infrastructure/scanning/clamav";
import { importPlace } from "@/modules/import-export/imports";
import { importPages } from "@/workflows/import-pages";

const options = z.object({
  titles: z.record(z.string().max(1000), z.string().max(1000)),
  publish: z.boolean(),
  key: z.string().min(1).max(200),
});

/** Imports Markdown files or a ZIP as new pages (14.2), with the titles chosen in the preview. */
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
    let raw: unknown;
    try {
      raw = JSON.parse(String(form.get("options") ?? "{}"));
    } catch {
      throw new AppError("validation_failed");
    }
    const chosen = options.parse(raw);
    const result = await importPages(
      getDatabase(),
      { storage: getFileStorage(), scanner: getScanner() },
      actor,
      { ...place, ...chosen, uploads: await uploadsOf(form) },
    );
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return importExportError(error, requestId);
  }
}
