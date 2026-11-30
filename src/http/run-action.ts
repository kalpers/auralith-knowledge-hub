import { headers } from "next/headers";

import { appUrl } from "@/config/runtime";
import { AppError, ERROR_CODES } from "@/infrastructure/errors/app-error";
import { createRequestId, errorResponse } from "@/infrastructure/errors/error-response";
import { RateLimitedError, type PersonLimit } from "@/infrastructure/rate-limit/rate-limit";
import { PASSWORD_REFUSALS, PasswordRefusedError } from "@/modules/auth/password-rules";
import type { Actor } from "@/modules/permissions/authorize";

import type { ActionState } from "./action-state";
import { getCurrentActor } from "./current-actor";
import { limitRequest, waitText } from "./rate-limits";
import { assertSameOrigin } from "./request-origin";

type Outcome = Omit<Extract<ActionState, { status: "done" }>, "status">;

/**
 * Runs a form action: checks its origin, finds the actor, counts it against its rate limits
 * (Phase 17 D11) and turns errors into safe messages.
 */
export async function runAction(
  work: (actor: Actor | null, requestId: string) => Promise<Outcome>,
  messages: Partial<Record<keyof typeof ERROR_CODES, string>> = {},
  limits: { person?: PersonLimit } = {},
): Promise<ActionState> {
  let requestId = createRequestId();
  try {
    const sent = await headers();
    assertSameOrigin(sent);
    const actor = await getCurrentActor();
    requestId = actor?.requestId ?? requestId;
    // Signed out, the only actions are the account link screens (13.2, 13.4).
    limitRequest(sent, actor, { ...limits, signedOut: "account-links" });
    const outcome = await work(actor, requestId);
    return { status: "done", ...outcome, link: outcome.link && appUrl(outcome.link) };
  } catch (error) {
    if (error instanceof PasswordRefusedError) {
      return { status: "failed", message: PASSWORD_REFUSALS[error.reason] };
    }
    if (error instanceof RateLimitedError) {
      return {
        status: "failed",
        code: "rate_limited",
        message: `Too many attempts. Try again ${waitText(error.retryAfterSeconds)}.`,
      };
    }
    const { code, message } = (await errorResponse(error, requestId).json()).error as {
      code: keyof typeof ERROR_CODES;
      message: string;
    };
    const known = error instanceof AppError || code === "validation_failed";
    return {
      status: "failed",
      code,
      message: (known && messages[code]) || (known ? message : `${message} (${requestId})`),
    };
  }
}

export function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}
