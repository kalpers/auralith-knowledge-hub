import { getEnv } from "../config/env";
import { loadLocalEnv } from "../config/tooling-env";
import { logger } from "../infrastructure/logging/logger";
import { createCollaborationServer, mayServeTestDocument } from "./server";

async function main() {
  const developmentFlag = process.argv.includes("--development");
  loadLocalEnv();
  const { NODE_ENV, COLLAB_HOST: host, COLLAB_PORT: port } = getEnv();

  const server = createCollaborationServer({
    host,
    port,
    allowTestDocument: mayServeTestDocument({ nodeEnv: NODE_ENV, developmentFlag, host }),
  });

  await server.listen();
  logger.info("Collaboration process ready", { port });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void server.destroy().finally(() => process.exit(0));
    });
  }
}

main().catch((error: unknown) => {
  logger.error("Collaboration process failed to start", { error });
  process.exit(1);
});
