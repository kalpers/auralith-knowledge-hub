/**
 * Starts background work in the web process. Next.js also compiles startup code for its Edge
 * runtime. The check and the import stay together so that build leaves the worker out.
 */
export async function startBackgroundWork(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startOutboxWorker } = await import("../infrastructure/outbox/worker");
    startOutboxWorker();
    const { allowLongUploads } = await import("../infrastructure/files/long-uploads");
    allowLongUploads();
  }
}
