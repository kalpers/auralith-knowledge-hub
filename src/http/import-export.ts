import { ERROR_CODES } from "@/infrastructure/errors/app-error";
import { errorResponse } from "@/infrastructure/errors/error-response";
import { ExportTooLargeError, MAX_EXPORT_PAGES, NothingToExportError } from "@/modules/import-export/exports";
import { ImportRefusedError, MAX_IMPORT_PAGES } from "@/modules/import-export/import-plan";
import { WORKER_SECONDS, WorkTooLongError } from "@/modules/import-export/worker-pool";
import { ZipRefusedError } from "@/modules/import-export/zip";
import { ImportClashError, ImportInvalidError } from "@/workflows/import-pages";

// Messages for refused exports and imports. Each says only what the person sent or may export.

const ZIP_MESSAGES: Record<ZipRefusedError["problem"], string> = {
  "not-a-zip": "Send one ZIP file, or Markdown files.",
  "too-many-entries": "An import may hold at most 2,000 files.",
  "too-large-unpacked": "The files may hold at most 500 MB in all.",
  "file-too-large": "One of the files is larger than the organization allows.",
};
const IMPORT_MESSAGES: Record<ImportRefusedError["problem"], string> = {
  "no-pages": "There are no Markdown files to import.",
  "too-many-pages": `At most ${MAX_IMPORT_PAGES} pages can be imported at once.`,
  "too-many-entries": ZIP_MESSAGES["too-many-entries"],
  "too-much-text": "An import may hold at most 20 MB of Markdown.",
};

function refusal(code: keyof typeof ERROR_CODES, message: string, requestId: string, keys?: string[]): Response {
  return Response.json(
    { error: { code, message, requestId, ...(keys && { keys }) } },
    { status: ERROR_CODES[code].status, headers: { "Cache-Control": "no-store" } },
  );
}

export function importExportError(error: unknown, requestId: string): Response {
  if (error instanceof ExportTooLargeError) {
    return refusal(
      "validation_failed",
      `This holds ${error.pages} pages you can export. At most ${MAX_EXPORT_PAGES} can be exported at once.`,
      requestId,
    );
  }
  if (error instanceof NothingToExportError) {
    return refusal("validation_failed", "Nothing here has been published yet.", requestId);
  }
  if (error instanceof ZipRefusedError) return refusal("validation_failed", ZIP_MESSAGES[error.problem], requestId);
  if (error instanceof ImportRefusedError) return refusal("validation_failed", IMPORT_MESSAGES[error.problem], requestId);
  if (error instanceof ImportInvalidError) {
    return refusal("validation_failed", "Some files can't be imported. Remove them and try again.", requestId, error.keys);
  }
  if (error instanceof WorkTooLongError) {
    return refusal(
      "validation_failed",
      `This took longer than ${WORKER_SECONDS} seconds and was stopped. Try fewer or smaller files, or fewer pages.`,
      requestId,
    );
  }
  if (error instanceof ImportClashError) {
    return refusal("conflict", "Some titles are used already. Choose new titles.", requestId, error.keys);
  }
  const response = errorResponse(error, requestId);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** The uploaded files of a form, as bytes. */
export async function uploadsOf(form: FormData): Promise<{ name: string; bytes: Uint8Array }[]> {
  const files = form.getAll("files").filter((value): value is File => value instanceof File);
  return Promise.all(files.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
}

/** Larger requests are refused before they are read (D18). */
export const MAX_IMPORT_REQUEST_BYTES = 520 * 1024 * 1024;
