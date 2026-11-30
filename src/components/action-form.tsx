"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, type ReactNode } from "react";

import type { ButtonKind } from "./fields";

const DANGER = /^(Delete|Remove|Move to trash|Archive|Turn off|Decline|Make a password reset|Sign out everywhere)/;
const QUIET = /^(Dismiss|Mark|End session|Cancel|Open|Stop watching|Send me a test)/;

/**
 * How a form's button looks, unless the screen says (Phase 16, D9): actions that remove or end
 * something look dangerous, small chores look secondary, and the rest are the screen's main action.
 */
export function kindFor(submit: string): ButtonKind {
  if (DANGER.test(submit)) return "danger";
  if (QUIET.test(submit)) return "secondary";
  return "primary";
}

import type { FormAction } from "@/http/action-state";

import { newRequestKey } from "./request-key";
import { SubmitButton } from "./submit-button";

/** A form that runs a server action and shows its result. */
export function ActionForm({
  action,
  submit,
  children,
  hideWhenDone = false,
  kind,
  icon,
  iconOnly = false,
  inline = false,
}: {
  action: FormAction;
  /** The button's text, and its accessible name. */
  submit: string;
  children?: ReactNode;
  hideWhenDone?: boolean;
  kind?: ButtonKind;
  icon?: ReactNode;
  /** Shows only the icon; `submit` stays the accessible name and tooltip. */
  iconOnly?: boolean;
  /** One button in a row of others, such as Watch beside Share (Phase 16, D8). */
  inline?: boolean;
}) {
  const router = useRouter();
  // Kept until the server answers, so sending again after a lost answer doesn't repeat the change.
  const key = useRef("");
  const [state, run, pending] = useActionState<Awaited<ReturnType<FormAction>>, FormData>(
    async (previous, form) => {
      key.current ||= newRequestKey();
      form.set("key", key.current);
      const next = await action(previous, form);
      key.current = "";
      return next;
    },
    { status: "idle" },
  );
  const path = state.status === "done" ? state.path : undefined;
  useEffect(() => {
    if (path) router.push(path);
  }, [path, router]);
  const done = state.status === "done";
  const button = (
    <SubmitButton pending={pending} kind={kind ?? (inline ? "secondary" : kindFor(submit))} label={iconOnly ? submit : undefined}>
      {icon}
      {!iconOnly && submit}
    </SubmitButton>
  );

  if (inline) {
    return (
      <form autoComplete="off" action={run} className="inline-flex items-center">
        {children}
        {button}
        <span aria-live="polite" className="sr-only">
          {state.status !== "idle" && state.message}
        </span>
        {state.status === "failed" && (
          <span role="alert" className="ml-2 text-sm text-danger">
            {state.message}
          </span>
        )}
      </form>
    );
  }

  return (
    <div className="my-4">
      {!(done && hideWhenDone) && (
        <form autoComplete="off" action={run} className="flex flex-col items-start gap-3">
          {children}
          {button}
        </form>
      )}
      <div aria-live="polite" className="mt-2 text-sm">
        {state.status === "failed" && (
          <p role="alert" className="rounded-md border-l-4 border-danger bg-danger-soft px-3 py-2 text-fg">
            {state.message}
          </p>
        )}
        {done && state.message && (
          <p role="status" className="rounded-md border-l-4 border-success bg-success-soft px-3 py-2 text-fg">
            {state.message}
          </p>
        )}
        {done && !state.message && <p role="status" />}
        {done && state.link && (
          <p>
            Copy this link now. It won&apos;t be shown again.
            <input
              aria-label="Link"
              readOnly
              value={state.link}
              className="mt-1 block w-full rounded-md border border-control p-2 font-mono text-sm"
            />
          </p>
        )}
        {done && state.codes && (
          <>
            <p>Keep these recovery codes somewhere safe. Each works once. They won&apos;t be shown again.</p>
            <ul aria-label="Recovery codes" className="font-mono">
              {state.codes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
          </>
        )}
        {done && state.setup && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- made on the server, never fetched */}
            <img src={state.setup.image} alt="Setup code for your authenticator app" width={200} height={200} />
            <p>
              Or enter this key: <code data-testid="setup-key">{state.setup.secret}</code>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
