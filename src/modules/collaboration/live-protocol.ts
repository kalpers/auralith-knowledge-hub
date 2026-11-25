/** What the browser and the collaboration process agree on. Safe to use in both. */

export const CONTENT_FIELD = "content";
export const TITLE_FIELD = "title";
export const MAX_TITLE = 200;

/** Names the live document of one generation of a page's draft. */
export function liveDocumentName(pageId: string, generation: number): string {
  return `${pageId}.${generation}`;
}

export type LiveEditor = { id: string; name: string; initials: string; color: string };

/** A request to be told what was received, starting with this, also has it stored first. */
export const STORE_REQUEST = "store.";

/** Messages from the collaboration process. */
export type LiveMessage =
  | { type: "you"; editor: LiveEditor }
  /** Everything sent before this request has been received. */
  | { type: "received"; request: string }
  | { type: "stored"; valid: boolean }
  | { type: "not-stored" }
  | { type: "full" };

/** The first letters of the first and last words. Those who share them differ by color and name. */
export function initialsOf(name: string): string {
  const words = name
    .normalize("NFC")
    .split(/\s+/)
    .map((word) => /[\p{L}\p{N}]\p{M}*/u.exec(word)?.[0])
    .filter((letter) => letter !== undefined);
  const chosen = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return chosen.join("").toUpperCase() || "?";
}

/** Dark enough for white text. */
export const EDITOR_COLORS = [
  "#b42318",
  "#175cd3",
  "#027a48",
  "#7a2e98",
  "#93370d",
  "#0b6478",
  "#c11574",
  "#3538cd",
  "#4d5f0a",
  "#6941c6",
  "#9c2a10",
  "#155e75",
  "#854a0e",
  "#1f5f3f",
  "#a11043",
  "#475467",
] as const;

/** The first color nobody has, or a repeat once all are taken. */
export function pickColor(taken: Iterable<string>): string {
  const used = [...taken];
  return (
    EDITOR_COLORS.find((color) => !used.includes(color)) ??
    EDITOR_COLORS[used.length % EDITOR_COLORS.length]
  );
}
