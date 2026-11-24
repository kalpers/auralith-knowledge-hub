import { getEnv } from "../config/env";
import { loadLocalEnv } from "../config/tooling-env";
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
  console.log(JSON.stringify({ level: "info", message: "Collaboration process ready", port }));

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void server.destroy().finally(() => process.exit(0));
    });
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(JSON.stringify({ level: "error", message }));
  process.exit(1);
});
