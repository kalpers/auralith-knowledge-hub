import { z } from "zod";

import { getDatabase } from "@/db";
import { getCurrentActor } from "@/http/current-actor";
import { limitRequest } from "@/http/rate-limits";
import { assertSameOrigin } from "@/http/request-origin";
import { createRequestId, errorResponse } from "@/infrastructure/errors/error-response";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { getScanner } from "@/infrastructure/scanning/clamav";
import { fileNameInput } from "@/modules/files/file-rules";
import { uploadFile } from "@/modules/files/uploads";

const input = z.object({
  pageId: z.uuid(),
  name: fileNameInput,
  place: z.enum(["editor", "list"]),
  unnamed: z.boolean(),
  declaredSize: z.int().nonnegative().optional(),
});

/** One file, as the body. Its name and place are in the address. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ pageId: string }> },
) {
  let requestId = createRequestId();
  try {
    assertSameOrigin(request.headers);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    limitRequest(request.headers, actor, { person: "upload" });
    const query = new URL(request.url).searchParams;
    const size = request.headers.get("content-length");
    const upload = input.parse({
      pageId: (await params).pageId,
      name: query.get("name"),
      place: query.get("place"),
      unnamed: query.get("unnamed") === "1",
      declaredSize: size === null ? undefined : Number(size),
    });
    const file = await uploadFile(
      getDatabase(),
      { storage: getFileStorage(), scanner: getScanner() },
      actor,
      { ...upload, body: request.body ?? new Blob().stream() },
    );
    return Response.json({ file }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
