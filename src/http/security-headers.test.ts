import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, STATIC_SECURITY_HEADERS } from "./security-headers";

const directives = (policy: string) =>
  new Map(policy.split("; ").map((part) => [part.split(" ")[0], part.split(" ").slice(1)]));

describe("contentSecurityPolicy (Phase 17 D15)", () => {
  const production = directives(
    contentSecurityPolicy({ nonce: "abc123", liveOrigin: "wss://live.example.org", development: false }),
  );

  it("runs only scripts with this request's nonce", () => {
    expect(production.get("script-src")).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
    expect(production.get("script-src")).not.toContain("'unsafe-inline'");
    expect(production.get("object-src")).toEqual(["'none'"]);
    expect(production.get("base-uri")).toEqual(["'none'"]);
  });

  it("allows eval only in development", () => {
    const development = directives(
      contentSecurityPolicy({ nonce: "n", liveOrigin: "ws://127.0.0.1:3101", development: true }),
    );
    expect(development.get("script-src")).toContain("'unsafe-eval'");
    expect(production.get("script-src")).not.toContain("'unsafe-eval'");
  });

  it("connects only here and to live editing, and can't be framed", () => {
    expect(production.get("connect-src")).toEqual(["'self'", "wss://live.example.org"]);
    expect(production.get("frame-ancestors")).toEqual(["'none'"]);
    expect(production.get("form-action")).toEqual(["'self'"]);
    expect(production.get("frame-src")).toEqual(["https:"]);
  });
});

it("sets the fixed headers on every response (D16)", () => {
  expect(Object.fromEntries(STATIC_SECURITY_HEADERS.map(({ key, value }) => [key, value]))).toMatchObject({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
  });
});
