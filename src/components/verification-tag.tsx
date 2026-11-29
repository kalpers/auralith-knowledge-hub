import { CircleAlert, CircleCheck, Clock } from "lucide-react";

import { VERIFICATION_LABELS, type VerificationState } from "@/modules/pages/verification-rules";

const LOOKS = {
  verified: { className: "bg-success-soft text-success", Icon: CircleCheck },
  needs_review: { className: "bg-warning-soft text-warning", Icon: Clock },
  outdated: { className: "bg-danger-soft text-danger", Icon: CircleAlert },
} satisfies Record<VerificationState, unknown>;

/** Verified, Needs review or Outdated, by a title (2.9, D5). */
export function VerificationTag({ state }: { state: VerificationState | null | undefined }) {
  if (!state) return null;
  const { className, Icon } = LOOKS[state];
  return (
    <span
      className={`ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 align-middle text-xs font-semibold ${className}`}
      data-verification={state}
    >
      <Icon aria-hidden size={12} />
      {VERIFICATION_LABELS[state]}
    </span>
  );
}
