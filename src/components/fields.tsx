import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { Logo } from "./logo";

/** Shared controls (Phase 16, D9). Colors come only from the theme tokens. */

export const inputClass =
  "block w-full rounded-md border border-control bg-canvas px-3 py-2 text-fg placeholder:text-muted disabled:opacity-60";

export function Field({ label, hint, ...input }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <label className="block w-full max-w-md text-sm font-medium">
      {label}
      <input autoComplete="off" required {...input} className={`mt-1 text-base font-normal ${inputClass}`} />
      {hint && <span className="mt-1 block font-normal text-muted">{hint}</span>}
    </label>
  );
}

export type ButtonKind = "primary" | "secondary" | "quiet" | "danger";

const BUTTON_BASE =
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const BUTTON_KINDS: Record<ButtonKind, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover",
  secondary: "border border-control bg-canvas text-fg hover:bg-hover",
  quiet: "text-fg hover:bg-hover",
  danger: "border border-danger bg-canvas text-danger hover:bg-danger-soft",
};

export function buttonClass(kind: ButtonKind = "secondary", extra = ""): string {
  return `${BUTTON_BASE} ${BUTTON_KINDS[kind]} ${extra}`;
}

export function Button({ kind, className = "", ...props }: ComponentProps<"button"> & { kind?: ButtonKind }) {
  return <button type="submit" {...props} className={buttonClass(kind, className)} />;
}

export function LinkButton({
  kind,
  className = "",
  ...props
}: ComponentProps<typeof Link> & { kind?: ButtonKind }) {
  return <Link {...props} className={buttonClass(kind, className)} />;
}

/** A centered card for screens before sign-in. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main" className="flex min-h-screen flex-col items-center justify-center bg-sidebar px-4 py-10">
      <div className="mb-6">
        <Logo size="lg" />
      </div>
      <div className="w-full max-w-md rounded-xl border border-line bg-raised p-6 shadow-sm sm:p-8">
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section className="mt-10" aria-labelledby={id} id={id ? `${id}-section` : undefined}>
      <h2 id={id} className="mb-3 border-b border-line pb-2 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const NOTICE_KINDS = {
  info: "border-info bg-info-soft",
  success: "border-success bg-success-soft",
  warning: "border-warning bg-warning-soft",
  danger: "border-danger bg-danger-soft",
  neutral: "border-line bg-sidebar",
};

/** A note set apart from the text, such as "Archived" or "Not published". */
export function Notice({
  kind = "neutral",
  children,
  className = "",
}: {
  kind?: keyof typeof NOTICE_KINDS;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`my-3 rounded-md border-l-4 px-4 py-2.5 text-sm ${NOTICE_KINDS[kind]} ${className}`}>{children}</div>
  );
}

const BADGE_KINDS = {
  neutral: "bg-hover text-fg",
  accent: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
};

export function Badge({ kind = "neutral", children }: { kind?: keyof typeof BADGE_KINDS; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-semibold ${BADGE_KINDS[kind]}`}>
      {children}
    </span>
  );
}

/** What a list shows when it has nothing in it. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{children}</p>;
}

/** A simple list of rows with dividers. */
export function List({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="divide-y divide-line rounded-md border border-line">
      {children}
    </ul>
  );
}
