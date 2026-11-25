import { getEnv } from "../config/env";
import { loadLocalEnv } from "../config/tooling-env";
import { closeDatabase } from "../db";
import { logger } from "../infrastructure/logging/logger";
import { takeInstanceLock, type InstanceLock } from "./instance-lock";
import { makeConsoleSafe } from "./safe-console";
import { CollaborationServer } from "./server";

const STOP_MS = 15_000;

async function main() {
  makeConsoleSafe();
  for (const event of ["uncaughtException", "unhandledRejection"] as const) {
    process.on(event, (error: unknown) => {
      logger.error("Collaboration process failed", { error });
      process.exit(1);
    });
  }
  loadLocalEnv();
  const { COLLAB_HOST: host, COLLAB_PORT: port } = getEnv();

  const running: { lock?: InstanceLock; server?: CollaborationServer } = {};
  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    // Whatever happens, the process ends.
    setTimeout(() => process.exit(1), STOP_MS).unref();
    await running.server?.stop();
    await running.lock?.release();
    await closeDatabase();
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void stop(0));
  }

  running.lock = await takeInstanceLock(() => void stop(1));
  running.server = new CollaborationServer({ host, port });
  await running.server.start();
  logger.info("Collaboration process ready", { port });
}

main().catch((error: unknown) => {
  logger.error("Collaboration process failed to start", { error });
  process.exit(1);
});
