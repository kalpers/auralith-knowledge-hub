import { Server } from "@hocuspocus/server";

/** The only document Phase 0 ever serves. It is kept in memory. */
export const TEST_DOCUMENT = "phase-0-test";

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

type Options = { host: string; port: number; allowTestDocument: boolean };

/**
 * The test document needs an explicit development flag, a non-production environment and a
 * loopback host, so a production start refuses every document (real ones start in Phase 5).
 */
export function mayServeTestDocument(input: {
  nodeEnv: string;
  developmentFlag: boolean;
  host: string;
}): boolean {
  return input.developmentFlag && input.nodeEnv !== "production" && LOOPBACK.has(input.host);
}

export function createCollaborationServer({ host, port, allowTestDocument }: Options): Server {
  return new Server({
    address: host,
    port,
    quiet: true,
    stopOnSignals: false,
    async onAuthenticate({ documentName }) {
      if (!allowTestDocument || documentName !== TEST_DOCUMENT) {
        throw new Error("Document refused");
      }
    },
    async onRequest({ request, response }) {
      const found = request.url === "/health";
      response.writeHead(found ? 200 : 404, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ status: found ? "ok" : "not found" }));
      // Hocuspocus answers the request itself unless this hook rejects with no error.
      return Promise.reject();
    },
  });
}
