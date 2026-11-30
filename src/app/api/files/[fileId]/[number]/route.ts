import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { createRequestId, errorResponse } from "@/infrastructure/errors/error-response";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { downloadFile } from "@/modules/files/downloads";

async function answer(
  request: Request,
  { params }: { params: Promise<{ fileId: string; number: string }> },
) {
  let requestId = createRequestId();
  try {
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor);
    return await downloadFile(getDatabase(), getFileStorage(), actor, {
      ...(await params),
      download: new URL(request.url).searchParams.has("download"),
      method: request.method,
      headers: request.headers,
      signal: request.signal,
    });
  } catch (error) {
    const response = errorResponse(error, requestId);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}

export { answer as GET, answer as HEAD };
