import type { NextConfig } from "next";

import { devOriginHosts, loadLocalEnv } from "./src/config/tooling-env";
import { STATIC_SECURITY_HEADERS } from "./src/http/security-headers";

loadLocalEnv();

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", ...devOriginHosts()],
  // Loaded by Node as published, rather than bundled: pdfmake reads its fonts' parsers at run time,
  // and Piscina starts worker threads from a file (D25). Yjs is loaded once, rather than once for
  // server components and once for rendering, which breaks its type checks (Phase 18).
  serverExternalPackages: ["pdfmake", "piscina", "yjs"],
  // A page may hold 1 MB of content, which is checked on arrival.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  // Content Security Policy and HSTS are set per request in src/proxy.ts (Phase 17 D15, D16).
  headers: async () => [{ source: "/:path*", headers: STATIC_SECURITY_HEADERS }],
};

export default nextConfig;
