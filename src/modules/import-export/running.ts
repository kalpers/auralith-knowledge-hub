import { AppError } from "@/infrastructure/errors/app-error";

// Exports and imports running now (D3). Exactly one web process runs, so counting here is enough.
// On globalThis for dev-server reloads. A cap on work at once, not a rate limit (Phase 17).

const MAX_PER_PERSON = 2;
const MAX_IN_ALL = 4;

const store = globalThis as typeof globalThis & { scribehallImportExport?: Map<string, number> };
const running = (store.scribehallImportExport ??= new Map<string, number>());

/** Counts one more for the person, or refuses as busy. The returned function ends it, once. */
export function claimRun(userId: string): () => void {
  const mine = running.get(userId) ?? 0;
  const total = [...running.values()].reduce((sum, value) => sum + value, 0);
  if (mine >= MAX_PER_PERSON || total >= MAX_IN_ALL) throw new AppError("busy");
  running.set(userId, mine + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const left = (running.get(userId) ?? 1) - 1;
    if (left > 0) running.set(userId, left);
    else running.delete(userId);
  };
}
