import type { NextConfig } from "next";

import { STATIC_SECURITY_HEADERS } from "./src/http/security-headers";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  // Loaded by Node as published, rather than bundled: pdfmake reads its fonts' parsers at run time,
  // and Piscina starts worker threads from a file (D25).
  serverExternalPackages: ["pdfmake", "piscina"],
  // A page may hold 1 MB of content, which is checked on arrival.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  // Content Security Policy and HSTS are set per request in src/proxy.ts (Phase 17 D15, D16).
  headers: async () => [{ source: "/:path*", headers: STATIC_SECURITY_HEADERS }],
};

export default nextConfig;
