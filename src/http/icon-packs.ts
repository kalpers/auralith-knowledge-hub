import { ERROR_CODES } from "@/infrastructure/errors/app-error";
import { errorResponse } from "@/infrastructure/errors/error-response";
import { IconPackRefusedError, MAX_PACK_ICONS } from "@/modules/drawing-icons/icon-pack-read";
import { WORKER_SECONDS, WorkTooLongError } from "@/modules/import-export/worker-pool";
import { ZipRefusedError } from "@/modules/import-export/zip";

// Messages for a refused icon pack upload (Phase 22 D5). Each says only what the admin sent.

/** Larger requests are refused before they are read. */
export const MAX_ICON_PACK_REQUEST_BYTES = 25 * 1024 * 1024;

const PACK_MESSAGES: Record<IconPackRefusedError["problem"], string> = {
  "no-icons": "There are no SVG icons that can be used. Send one ZIP of SVG files, or SVG files.",
  "too-many-icons": `A pack may hold at most ${MAX_PACK_ICONS.toLocaleString("en")} icons.`,
  "too-large": "The icons are too large in all. Split them into smaller packs.",
};
const ZIP_MESSAGES: Record<ZipRefusedError["problem"], string> = {
  "not-a-zip": "Send one ZIP of SVG files, or SVG files.",
  "too-many-entries": PACK_MESSAGES["too-many-icons"],
  "too-large-unpacked": "The ZIP holds too much once unpacked.",
  "file-too-large": "One of the SVG files is larger than 512 KB.",
};

function refusal(code: keyof typeof ERROR_CODES, message: string, requestId: string): Response {
  return Response.json(
    { error: { code, message, requestId } },
    { status: ERROR_CODES[code].status, headers: { "Cache-Control": "no-store" } },
  );
}

export function iconPackError(error: unknown, requestId: string): Response {
  if (error instanceof IconPackRefusedError) return refusal("validation_failed", PACK_MESSAGES[error.problem], requestId);
  if (error instanceof ZipRefusedError) return refusal("validation_failed", ZIP_MESSAGES[error.problem], requestId);
  if (error instanceof WorkTooLongError) {
    return refusal("validation_failed", `Reading the icons took longer than ${WORKER_SECONDS} seconds. Try a smaller pack.`, requestId);
  }
  const response = errorResponse(error, requestId);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
