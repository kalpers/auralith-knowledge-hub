import { VERIFICATION_LABELS, type VerificationState } from "@/modules/pages/verification-rules";

/** Verified, Needs review or Outdated, by a title (D5). Plain until Phase 16. */
export function VerificationTag({ state }: { state: VerificationState | null | undefined }) {
  if (!state) return null;
  return (
    <span className="ml-2 border px-1 text-sm font-normal" data-verification={state}>
      {VERIFICATION_LABELS[state]}
    </span>
  );
}
