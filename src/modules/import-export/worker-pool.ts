import path from "node:path";
import { pathToFileURL } from "node:url";

import { Piscina } from "piscina";

import { AppError } from "@/infrastructure/errors/app-error";
import { IconPackRefusedError, type PackRead, type PackUpload } from "@/modules/drawing-icons/icon-pack-read";

import { ImportRefusedError, type ImportPlan, type Upload } from "./import-plan";
import type { DrawPdfTask, Refusal, WorkerOutcome, WorkerTask } from "./worker-tasks";
import { ZipRefusedError } from "./zip";

// Reading uploads and drawing PDFs, in worker threads (D25). The web process's own thread only
// waits for them, so other people's requests are served meanwhile. At most WORKER_THREADS run at
// once; more wait here, and running.ts already bounds how many may wait.

export const WORKER_THREADS = 2;
/** Work stopped after this long, counted from when it starts rather than while it waits. */
export const WORKER_SECONDS = 60;
/** Threads left idle this long end, to give their memory back. */
const IDLE_MILLISECONDS = 5 * 60_000;

/** Work that ran longer than WORKER_SECONDS and was stopped. */
export class WorkTooLongError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

type Pool = { piscina: Piscina<WorkerTask, WorkerOutcome>; running: number; waiting: (() => void)[] };

// On globalThis, so a dev-server reload keeps one pool rather than starting another.
const store = globalThis as typeof globalThis & { auralithWorkers?: Pool };

function pool(): Pool {
  store.auralithWorkers ??= {
    piscina: new Piscina({
      filename: pathToFileURL(path.join(process.cwd(), "src", "modules", "import-export", "worker-entry.mjs")).href,
      minThreads: 0,
      maxThreads: WORKER_THREADS,
      idleTimeout: IDLE_MILLISECONDS,
    }),
    running: 0,
    waiting: [],
  };
  return store.auralithWorkers;
}

async function slot(work: Pool): Promise<() => void> {
  if (work.running >= WORKER_THREADS) await new Promise<void>((resolve) => work.waiting.push(resolve));
  else work.running += 1;
  let freed = false;
  return () => {
    if (freed) return;
    freed = true;
    // The slot passes straight to the next waiting task, if any.
    const next = work.waiting.shift();
    if (next) next();
    else work.running -= 1;
  };
}

function refusalError(refused: Refusal): Error {
  if (refused.kind === "zip") return new ZipRefusedError(refused.problem);
  if (refused.kind === "icon-pack") return new IconPackRefusedError(refused.problem);
  return new ImportRefusedError(refused.problem);
}

async function run(task: WorkerTask, seconds: number): Promise<Extract<WorkerOutcome, { ok: true }>["value"]> {
  const work = pool();
  const free = await slot(work);
  try {
    // Aborting a task that has started ends its thread, so a file that reads forever can't hold one.
    const signal = AbortSignal.timeout(seconds * 1000);
    let outcome: WorkerOutcome;
    try {
      outcome = await work.piscina.run(task, { signal });
    } catch (error) {
      if (signal.aborted) throw new WorkTooLongError();
      throw error;
    }
    if (!outcome.ok) throw refusalError(outcome.refused);
    return outcome.value;
  } finally {
    free();
  }
}

/** The plan of an import, read in a worker thread. Refusals are thrown as when read here. */
export async function readUploadsInWorker(
  uploads: Upload[],
  fileBytes: number,
  seconds = WORKER_SECONDS,
): Promise<ImportPlan> {
  return (await run({ task: "read-uploads", uploads, fileBytes }, seconds)) as ImportPlan;
}

/** An uploaded icon pack, read and cleaned in a worker thread (Phase 22 D8). */
export async function readIconPackInWorker(uploads: PackUpload[], seconds = WORKER_SECONDS): Promise<PackRead> {
  return (await run({ task: "read-icon-pack", uploads }, seconds)) as PackRead;
}

/** A PDF, drawn in a worker thread. */
export async function drawPdfInWorker(input: DrawPdfTask, seconds = WORKER_SECONDS): Promise<Uint8Array> {
  return (await run({ task: "draw-pdf", ...input }, seconds)) as Uint8Array;
}
