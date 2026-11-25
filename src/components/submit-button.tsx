"use client";

import { useSyncExternalStore, type ReactNode } from "react";

import { Button } from "./fields";

const subscribe = () => () => {};

/**
 * Disabled until the page's script is ready. Before that a form would post natively, which browsers
 * send without an origin under this site's referrer policy, so the server refuses it.
 */
export function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return <Button disabled={!ready || pending}>{children}</Button>;
}
