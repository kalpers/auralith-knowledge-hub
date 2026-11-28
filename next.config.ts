import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  // Loaded by Node as published, rather than bundled, as it reads its fonts' parsers at run time.
  serverExternalPackages: ["pdfmake"],
  // A page may hold 1 MB of content, which is checked on arrival.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  headers: async () => [
    { source: "/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
  ],
};

export default nextConfig;
