import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { assertSameOrigin } from "@/http/request-origin";
import { AppError } from "@/infrastructure/errors/app-error";
import { createRequestId, errorResponse } from "@/infrastructure/errors/error-response";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { getScanner } from "@/infrastructure/scanning/clamav";
import { MAX_PHOTO_BYTES, setMyPhoto } from "@/modules/organization/profiles";

/** The signed-in person's new photo, as the body (D17). */
export async function POST(request: Request) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "upload" });
    if (Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) throw new AppError("too_large");
    const photo = await setMyPhoto(
      getDatabase(),
      { storage: getFileStorage(), scanner: getScanner() },
      actor,
      request.body ?? new Blob().stream(),
    );
    return Response.json(photo, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
