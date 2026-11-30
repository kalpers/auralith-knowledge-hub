import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";

import { PRODUCT_NAME } from "@/config/product";
import { loadAppearance } from "@/http/appearance";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: PRODUCT_NAME, template: `%s · ${PRODUCT_NAME}` },
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
};

/**
 * The mode is set here on the server, and CSS follows the device for "system" (Phase 16, D2), so
 * nothing runs before the page draws.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every screen renders on request, so each gets its own script nonce (Phase 17 D15).
  await connection();
  const appearance = await loadAppearance();
  return (
    <html lang="en" data-theme={appearance}>
      <body className="min-h-screen bg-canvas text-fg antialiased">
        <a
          href="#main"
          className="skip-link sr-only z-50 rounded-md bg-accent px-3 py-2 font-medium text-on-accent focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
