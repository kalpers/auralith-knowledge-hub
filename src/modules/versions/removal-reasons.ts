/** Why a version was removed. Audited, so a fixed list. */
export const REMOVAL_REASONS = [
  "personal-data",
  "credential",
  "confidential",
  "legal",
  "other",
] as const;
export type RemovalReason = (typeof REMOVAL_REASONS)[number];

export const REMOVAL_REASON_LABELS: Record<RemovalReason, string> = {
  "personal-data": "Personal data",
  credential: "Password or key",
  confidential: "Confidential",
  legal: "Legal",
  other: "Other",
};
