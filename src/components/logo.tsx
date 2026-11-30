import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/config/product";

/** The name mark (Phase 16, D6): an open book drawn with one line, and the name. Original artwork. */
export function LogoGlyph({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden focusable="false">
      <rect width="32" height="32" rx="7" fill="var(--color-accent)" />
      <path
        d="M7 10.5c3.2-1.4 6.3-1.2 9 .9 2.7-2.1 5.8-2.3 9-.9v11c-3.2-1.3-6.3-1.1-9 1-2.7-2.1-5.8-2.3-9-1z M16 11.4v11.1"
        fill="none"
        stroke="var(--color-on-accent)"
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Logo({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
      <LogoGlyph className={size === "lg" ? "h-9 w-9" : "h-7 w-7"} />
      {size === "lg" ? (
        <span className="text-2xl">{PRODUCT_NAME}</span>
      ) : (
        // On a phone the full name crowds out the app bar's buttons, so the short name stands in.
        <span className="text-lg">
          <span className="sm:hidden">{PRODUCT_SHORT_NAME}</span>
          <span className="hidden sm:inline">{PRODUCT_NAME}</span>
        </span>
      )}
    </span>
  );
}
