import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { deriveKey } from "@/modules/auth/secrets";

const connectClaims = z.strictObject({
  use: z.literal("connect"),
  pageId: z.uuid(),
  generation: z.int().positive(),
  schemaVersion: z.int().positive(),
  userId: z.uuid(),
  sessionId: z.uuid(),
});
const storeClaims = z.strictObject({ use: z.literal("store"), pageId: z.uuid() });

type ClaimsByUse = {
  connect: z.infer<typeof connectClaims>;
  store: z.infer<typeof storeClaims>;
};
const schemas = { connect: connectClaims, store: storeClaims };
const LIFETIME_SECONDS = { connect: 60, store: 30 };
const MAX_LENGTH = 2000;

function sign(payload: string): Buffer {
  return createHmac("sha256", deriveKey("collaboration")).update(payload).digest();
}

/** A signed token for one use. It holds IDs only, and is checked against the database when used. */
export function createLiveToken(claims: ClaimsByUse["connect"] | ClaimsByUse["store"]): string {
  const expires = Date.now() + LIFETIME_SECONDS[claims.use] * 1000;
  const payload = Buffer.from(JSON.stringify({ claims, expires })).toString("base64url");
  return `${payload}.${sign(payload).toString("base64url")}`;
}

/** The claims, or undefined if the token is altered, expired or made for another use. */
export function readLiveToken<U extends keyof ClaimsByUse>(
  use: U,
  token: string,
): ClaimsByUse[U] | undefined {
  if (token.length > MAX_LENGTH) return undefined;
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return undefined;

  const given = Buffer.from(signature, "base64url");
  const expected = sign(payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;

  const { claims, expires } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    claims: unknown;
    expires: number;
  };
  if (expires <= Date.now()) return undefined;
  const parsed = schemas[use].safeParse(claims);
  return parsed.success ? (parsed.data as ClaimsByUse[U]) : undefined;
}
