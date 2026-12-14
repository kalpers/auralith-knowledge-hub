"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";

import { drawingIconsAction } from "@/app/drawing-icons/actions";
import type { IconView } from "@/modules/drawing-icons/icon-tree";

// Uploaded icons the editor draws, asked for in groups and kept while the page is open (Phase 22).
// The palette and the drawings in a page share them. An icon that is gone is remembered as gone,
// and drawn as a placeholder.

const AT_ONCE = 200;
const known = new Map<string, IconView | null>();
const waiting = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let version = 0;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

async function ask(): Promise<void> {
  timer = undefined;
  const ids = [...waiting].slice(0, AT_ONCE);
  for (const id of ids) waiting.delete(id);
  if (waiting.size > 0) timer = setTimeout(() => void ask(), 0);
  const result = await drawingIconsAction(ids).catch(() => undefined);
  if (result?.status !== "done") {
    // Asked again next time it is needed.
    return;
  }
  for (const id of ids) known.set(id, null);
  for (const icon of result.icons ?? []) known.set(icon.id, icon);
  changed();
}

/** Asks for icons not known yet. */
export function wantIcons(ids: Iterable<string>): void {
  let added = false;
  for (const id of ids) {
    if (known.has(id) || waiting.has(id)) continue;
    waiting.add(id);
    added = true;
  }
  if (added) timer ??= setTimeout(() => void ask(), 30);
}

/** Icons handed over already, such as those a page arrived with. */
export function addIcons(icons: Iterable<IconView>): void {
  for (const icon of icons) known.set(icon.id, icon);
  changed();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The uploaded icons among these IDs that have arrived, asking for the rest. */
export function useUploadedIcons(ids: readonly string[]): Record<string, IconView> {
  const key = [...new Set(ids)].sort().join(",");
  const now = useSyncExternalStore(subscribe, () => version, () => 0);
  useEffect(() => {
    if (key) wantIcons(key.split(","));
  }, [key]);
  return useMemo(() => {
    void now;
    const found: Record<string, IconView> = {};
    for (const id of key ? key.split(",") : []) {
      const icon = known.get(id);
      if (icon) found[id] = icon;
    }
    return found;
  }, [key, now]);
}
