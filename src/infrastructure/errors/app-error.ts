export const ERROR_CODES = {
  validation_failed: { status: 400, message: "The request is not valid." },
  unauthenticated: { status: 401, message: "Sign in to continue." },
  forbidden: { status: 403, message: "You can't do this." },
  not_found: { status: 404, message: "Not found or no access." },
  conflict: { status: 409, message: "This was changed elsewhere. Reload and try again." },
  too_large: { status: 413, message: "This file is too large." },
  too_many: { status: 429, message: "Too many uploads at once. Wait for one to finish." },
  too_many_files: { status: 409, message: "This page has as many files as it can hold." },
  busy: { status: 429, message: "Too many exports or imports are running. Try again shortly." },
  infected: { status: 422, message: "This file was refused, because it may hold a virus." },
  scanner_unavailable: { status: 503, message: "Files can't be checked for viruses now. Try again later." },
  storage_unavailable: { status: 503, message: "Files can't be reached now. Try again later." },
  unavailable: { status: 503, message: "Live editing can't be reached. Try again soon." },
  rate_limited: { status: 429, message: "Too many requests. Wait a little, then try again." },
  internal_error: { status: 500, message: "Something went wrong." },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** An expected failure. Each code has one fixed message, so a response can't reveal more. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    options?: { cause?: unknown },
  ) {
    super(ERROR_CODES[code].message, options);
    this.name = "AppError";
  }
}
