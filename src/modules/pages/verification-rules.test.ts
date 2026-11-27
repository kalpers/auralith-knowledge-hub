import { describe, expect, it } from "vitest";

import {
  addDays,
  addMonths,
  defaultValidUntil,
  isAllowedValidUntil,
  isCalendarDate,
  outdatedReasonInput,
  reminderDue,
  utcToday,
  validUntilRange,
  verificationState,
} from "./verification-rules";

describe("dates in UTC (D4)", () => {
  it("takes today from UTC, whatever the local time", () => {
    expect(utcToday(new Date("2026-11-27T23:30:00-05:00"))).toBe("2026-11-28");
    expect(utcToday(new Date("2026-11-27T00:10:00+02:00"))).toBe("2026-11-26");
  });

  it("adds days and months across ends of months and leap years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2027-08-31", 6)).toBe("2028-02-29");
    expect(defaultValidUntil("2026-11-27")).toBe("2027-05-27");
  });

  it("knows real calendar dates", () => {
    expect(isCalendarDate("2028-02-29")).toBe(true);
    for (const value of ["2027-02-29", "2027-13-01", "2027-1-01", "27-01-01", "2027-01-01T00:00", ""]) {
      expect(isCalendarDate(value), value).toBe(false);
    }
  });

  it("allows tomorrow to 3 years ahead (D3)", () => {
    const today = "2026-11-27";
    expect(validUntilRange(today)).toEqual({ min: "2026-11-28", max: "2029-11-27" });
    expect(isAllowedValidUntil("2026-11-28", today)).toBe(true);
    expect(isAllowedValidUntil("2029-11-27", today)).toBe(true);
    expect(isAllowedValidUntil("2026-11-27", today)).toBe(false);
    expect(isAllowedValidUntil("2029-11-28", today)).toBe(false);
  });
});

describe("state (D1)", () => {
  const verified = (validUntil: string) => ({ verificationStatus: "verified" as const, validUntil });

  it("needs review from the day after the date", () => {
    expect(verificationState(verified("2026-11-27"), "2026-11-27")).toBe("verified");
    expect(verificationState(verified("2026-11-26"), "2026-11-27")).toBe("needs_review");
    expect(verificationState({ verificationStatus: "outdated", validUntil: null }, "2026-11-27")).toBe("outdated");
    expect(verificationState({ verificationStatus: null, validUntil: null }, "2026-11-27")).toBeNull();
  });

  it("reminds 14 days ahead, once per date (D6)", () => {
    const page = { ...verified("2026-12-11"), remindedFor: null };
    expect(reminderDue(page, "2026-11-26")).toBe(false);
    expect(reminderDue(page, "2026-11-27")).toBe(true);
    expect(reminderDue({ ...page, remindedFor: "2026-12-11" }, "2026-11-30")).toBe(false);
    expect(reminderDue({ ...page, remindedFor: "2026-06-01" }, "2026-11-30")).toBe(true);
    expect(reminderDue({ verificationStatus: "outdated", validUntil: null, remindedFor: null }, "2026-11-30")).toBe(false);
  });
});

describe("Outdated reasons", () => {
  it("keeps line breaks, removes what doesn't show, and limits length", () => {
    expect(outdatedReasonInput.parse(" See\r\nthe new one​ ")).toBe("See\nthe new one");
    expect(outdatedReasonInput.parse("   ")).toBeNull();
    expect(outdatedReasonInput.safeParse("x".repeat(301)).success).toBe(false);
    expect(outdatedReasonInput.safeParse("bell\u0007").success).toBe(false);
  });
});
