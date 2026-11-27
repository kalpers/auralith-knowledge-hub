import { z } from "zod";

// Dates are calendar dates in UTC, written YYYY-MM-DD (D4).

export const DEFAULT_VALID_MONTHS = 6;
export const MAX_VALID_YEARS = 3;
export const REMINDER_DAYS = 14;
export const MAX_OUTDATED_REASON = 300;

export type VerificationStatus = "verified" | "outdated";
/** What readers are shown. Needs review is worked out, never stored (D1). */
export type VerificationState = "verified" | "needs_review" | "outdated";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today in UTC. */
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

export function addDays(day: string, days: number): string {
  const date = toDate(day);
  date.setUTCDate(date.getUTCDate() + days);
  return utcToday(date);
}

/** The same day some months later, or the month's last day if it has no such day. */
export function addMonths(day: string, months: number): string {
  const date = toDate(day);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), last));
  return utcToday(target);
}

/** A real calendar date, such as 2027-02-28 but not 2027-02-30. */
export function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const date = toDate(value);
  return !Number.isNaN(date.getTime()) && utcToday(date) === value;
}

export function defaultValidUntil(today: string): string {
  return addMonths(today, DEFAULT_VALID_MONTHS);
}

/** From tomorrow to 3 years ahead (D3). */
export function validUntilRange(today: string): { min: string; max: string } {
  return { min: addDays(today, 1), max: addMonths(today, MAX_VALID_YEARS * 12) };
}

export function isAllowedValidUntil(value: string, today: string): boolean {
  if (!isCalendarDate(value)) return false;
  const { min, max } = validUntilRange(today);
  return value >= min && value <= max;
}

export function verificationState(
  page: { verificationStatus: VerificationStatus | null; validUntil: string | null },
  today: string,
): VerificationState | null {
  if (page.verificationStatus === "outdated") return "outdated";
  if (page.verificationStatus !== "verified" || page.validUntil === null) return null;
  // The valid-to date is the last good day.
  return page.validUntil < today ? "needs_review" : "verified";
}

/** Whether the owner is reminded now: 14 days ahead or less, once for each date (D6). */
export function reminderDue(
  page: { verificationStatus: VerificationStatus | null; validUntil: string | null; remindedFor: string | null },
  today: string,
): boolean {
  if (page.verificationStatus !== "verified" || page.validUntil === null) return false;
  if (page.remindedFor === page.validUntil) return false;
  return addDays(page.validUntil, -REMINDER_DAYS) <= today;
}

export const VERIFICATION_LABELS: Record<VerificationState, string> = {
  verified: "Verified",
  needs_review: "Needs review",
  outdated: "Outdated",
};

/** A reason without characters that don't show, on one or more lines. */
export const outdatedReasonInput = z
  .string()
  .transform((value) => value.normalize("NFC").replace(/[\p{Cf}]/gu, "").replace(/\r\n?/g, "\n").trim())
  .refine((value) => [...value].length <= MAX_OUTDATED_REASON && value.isWellFormed())
  .refine((value) => !/[\p{Cc}]/u.test(value.replace(/\n/g, "")))
  .transform((value) => (value === "" ? null : value));
