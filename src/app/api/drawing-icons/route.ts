import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { iconPackError, MAX_ICON_PACK_REQUEST_BYTES } from "@/http/icon-packs";
import { uploadsOf } from "@/http/import-export";
import { limitRequest } from "@/http/rate-limits";
import { assertSameOrigin } from "@/http/request-origin";
import { AppError } from "@/infrastructure/errors/app-error";
import { createRequestId } from "@/infrastructure/errors/error-response";
import { uploadIconPack } from "@/modules/drawing-icons/drawing-icons";

/** Uploads an icon pack for drawings (3.12, Phase 22 D5). The module checks drawing-icons.manage. */
export async function POST(request: Request) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "import" });
    if (!actor) throw new AppError("unauthenticated");
    if (Number(request.headers.get("content-length") ?? 0) > MAX_ICON_PACK_REQUEST_BYTES) throw new AppError("too_large");
    const form = await request.formData();
    const result = await uploadIconPack(getDatabase(), actor, {
      name: String(form.get("name") ?? ""),
      sourceNote: String(form.get("sourceNote") ?? ""),
      uploads: await uploadsOf(form),
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return iconPackError(error, requestId);
  }
}
