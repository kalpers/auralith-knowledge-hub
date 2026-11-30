/**
 * The Content Security Policy for screens (Phase 17 D15). No script runs without this request's
 * nonce; Next.js adds the nonce to its own scripts as it renders. Inline styles stay allowed for
 * React `style` attributes and Mermaid's SVG styles, and can't run code. Embeds may be any https://
 * address here because the server already allows only the embed rules' sites into content.
 */
export function contentSecurityPolicy(input: { nonce: string; liveOrigin: string; development: boolean }): string {
  // React in development rebuilds error stacks with eval. Never in a production build.
  const devEval = input.development ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${input.nonce}' 'strict-dynamic'${devEval}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    `connect-src 'self' ${input.liveOrigin}`,
    "frame-src https:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** On every response, set in next.config.ts (D16). They depend on nothing at run time. */
export const STATIC_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

/** Only over HTTPS, read at run time so one build serves both (D16). */
export const STRICT_TRANSPORT_SECURITY = "max-age=31536000";
