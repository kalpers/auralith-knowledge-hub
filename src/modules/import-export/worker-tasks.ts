import { IconPackRefusedError, readIconPack, type PackRead, type PackUpload } from "@/modules/drawing-icons/icon-pack-read";
import { fileKey } from "@/modules/files/file-views";

import type { ExportPlan } from "./export-model";
import { ImportRefusedError, readUploads, type ImportPlan, type Upload } from "./import-plan";
import { renderPdf } from "./pdf-render";
import { pdfDefinition, type Paper } from "./pdf-write";
import { ZipRefusedError } from "./zip";

// The slow, pure work of imports and exports, run in a worker thread so the web process's own
// thread keeps serving requests (D25). Tasks take and return only data: no database, storage,
// configuration or permission check is reached from here. Those stay on the main thread.

export type DrawPdfTask = {
  plan: ExportPlan;
  paper: Paper;
  tree: boolean;
  /** The app's address, so links in the PDF lead back to it. */
  baseUrl: string;
  /** Pictures to draw, by file key. A damaged one shows as its name. */
  pictures: { key: string; bytes: Uint8Array }[];
};

export type WorkerTask =
  | { task: "read-uploads"; uploads: Upload[]; fileBytes: number }
  | { task: "read-icon-pack"; uploads: PackUpload[] }
  | ({ task: "draw-pdf" } & DrawPdfTask);

/** A refusal crosses threads as data, since an error loses its class on the way. */
export type Refusal =
  | { kind: "zip"; problem: ZipRefusedError["problem"] }
  | { kind: "import"; problem: ImportRefusedError["problem"] }
  | { kind: "icon-pack"; problem: IconPackRefusedError["problem"] };

export type WorkerOutcome = { ok: true; value: ImportPlan | PackRead | Uint8Array } | { ok: false; refused: Refusal };

/** Bytes as pdfmake takes them. A Buffer arrives from another thread as a plain Uint8Array. */
const asBuffer = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export async function drawPdf({ plan, paper, tree, baseUrl, pictures }: DrawPdfTask): Promise<Uint8Array> {
  const images: Record<string, Buffer> = {};
  const keys = new Map<string, string>();
  for (const { key, bytes } of pictures) {
    const picture = asBuffer(bytes);
    try {
      // A damaged picture would stop the whole document, so each is tried on its own first.
      await renderPdf({ content: [{ image: "picture", width: 1 }], images: { picture } });
    } catch {
      continue;
    }
    const name = `image-${keys.size}`;
    images[name] = picture;
    keys.set(key, name);
  }
  const exported = new Set(plan.pages.map(({ id }) => id));
  const url = (path: string) => new URL(path, baseUrl).toString();
  const definition = pdfDefinition(plan, {
    paper,
    tree,
    images,
    context: {
      page: (id, path) => (exported.has(id) ? `#page-${id}` : path ? url(path) : undefined),
      url,
      image: (file) => keys.get(fileKey(file)),
    },
  });
  return new Uint8Array(await renderPdf(definition));
}

export async function runTask(task: WorkerTask): Promise<WorkerOutcome> {
  try {
    if (task.task === "read-uploads") return { ok: true, value: readUploads(task.uploads, task.fileBytes) };
    if (task.task === "read-icon-pack") return { ok: true, value: readIconPack(task.uploads) };
    return { ok: true, value: await drawPdf(task) };
  } catch (error) {
    if (error instanceof ZipRefusedError) return { ok: false, refused: { kind: "zip", problem: error.problem } };
    if (error instanceof ImportRefusedError) return { ok: false, refused: { kind: "import", problem: error.problem } };
    if (error instanceof IconPackRefusedError) return { ok: false, refused: { kind: "icon-pack", problem: error.problem } };
    throw error;
  }
}
