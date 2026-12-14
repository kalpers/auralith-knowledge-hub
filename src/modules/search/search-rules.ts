import { z } from "zod";

import { serviceName } from "@/modules/pages/cloud-services";
import { visitContent, type PageContent } from "@/modules/pages/content";

// Rules without the database: what is indexed, labels, queries and excerpts.

export const SEARCH_LANGUAGES = ["english", "simple"] as const;
export type SearchLanguage = (typeof SEARCH_LANGUAGES)[number];
export const SEARCH_LANGUAGE_LABELS: Record<SearchLanguage, string> = {
  english: "English, matching forms of a word (\"plans\" finds \"plan\")",
  simple: "Exact words, for any other language",
};

export const SEARCH_KINDS = ["page", "comment", "file"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export const MAX_QUERY = 200;
export const MAX_LABEL = 50;
export const MAX_LABELS_PER_PAGE = 50;
export const PER_SCREEN = 20;
export const EXCERPT = 200;
/** Enough of a long page to find it by. PostgreSQL limits a vector to 1 MB. */
export const MAX_INDEXED = 200_000;

/** Marks around matched words in an excerpt. Never in indexed text, which drops such characters. */
export const MATCH_START = "";
export const MATCH_END = "";

const clean = (text: string) => text.replace(/[\p{C}\s]+/gu, " ").trim();

/**
 * The text people read on a page, with each person mentioned by name. Diagram code and embedded
 * addresses aren't read, so they aren't indexed (D2).
 */
export function pageText(
  content: PageContent,
  names: Record<string, string>,
): { text: string; namedUserIds: string[] } {
  const parts: string[] = [];
  const named = new Set<string>();
  visitContent(content, (node) => {
    switch (node.type) {
      case "text":
        parts.push(node.text);
        break;
      case "mention":
        named.add(node.attrs.userId);
        parts.push(` ${names[node.attrs.userId] ?? ""} `);
        break;
      case "status":
        parts.push(` ${node.attrs.label} `);
        break;
      case "expand":
        parts.push(`\n${node.attrs.title}\n`);
        break;
      case "media":
        parts.push(`\n${node.attrs.caption ?? ""} ${node.attrs.alt ?? ""}\n`);
        break;
      // A drawing's words are read, unlike Mermaid code (Phase 21 D9).
      case "canvas":
        parts.push(`\n${node.attrs.description}\n`);
        break;
      // A service's name and vendor are words too, so "Snowflake" finds the drawings using it (Phase 22 D15).
      case "canvasShape":
        parts.push(`\n${node.attrs.text ?? ""} ${node.attrs.service ? (serviceName(node.attrs.service) ?? "") : ""}\n`);
        break;
      case "canvasLine":
        parts.push(`\n${node.attrs.text ?? ""}\n`);
        break;
      case "hardBreak":
        parts.push(" ");
        break;
      default:
        // Each block, list item and cell is apart from the next.
        parts.push("\n");
    }
  });
  return { text: [...clean(parts.join(""))].slice(0, MAX_INDEXED).join(""), namedUserIds: [...named] };
}

/** A label as stored: lowercase letters in any language, digits, "-" and "_" (D13). */
export const labelInput = z
  .string()
  .transform((value) => value.normalize("NFKC").trim().toLowerCase())
  .pipe(z.string().regex(new RegExp(`^[\\p{L}\\p{M}\\p{N}_-]{1,${MAX_LABEL}}$`, "u")));

/** Labels typed together, apart by spaces or commas. */
export function splitLabels(value: string): string[] {
  const names = value
    .split(/[\s,]+/u)
    .filter((part) => part !== "")
    .map((part) => labelInput.parse(part));
  return [...new Set(names)];
}

/** The query as typed, or nothing when it is blank (D5). */
export function queryText(value: string): string {
  return [...clean(value)].slice(0, MAX_QUERY).join("");
}

/**
 * Words and the starts of words, for quick find (D12): each word must begin some word of the title.
 * Only letters and digits reach the query, so nothing typed can break it.
 */
export function prefixQuery(value: string): string | undefined {
  const words = queryText(value)
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word !== "")
    .slice(0, 10);
  if (words.length === 0) return undefined;
  return words.map((word) => `'${word}':*`).join(" & ");
}

export type ExcerptPart = { text: string; match: boolean };

/** An excerpt as parts, matched or not, to be drawn as text (D9). At most EXCERPT characters. */
export function splitExcerpt(value: string): ExcerptPart[] {
  const parts: ExcerptPart[] = [];
  let room = EXCERPT;
  let match = false;
  for (const piece of value.split(new RegExp(`([${MATCH_START}${MATCH_END}])`, "u"))) {
    if (piece === MATCH_START || piece === MATCH_END) {
      match = piece === MATCH_START;
      continue;
    }
    const text = [...piece.replace(/[\p{C}]+/gu, " ")].slice(0, room).join("");
    room -= [...text].length;
    if (text === "") continue;
    const last = parts.at(-1);
    if (last && last.match === match) last.text += text;
    else parts.push({ text, match });
    if (room === 0) break;
  }
  if (room === 0 && parts.length > 0) parts.at(-1)!.text += "…";
  return parts;
}

export const DATE_RANGES = ["any", "day", "week", "month", "year"] as const;
export type DateRange = (typeof DATE_RANGES)[number];
const DAYS: Record<Exclude<DateRange, "any">, number> = { day: 1, week: 7, month: 31, year: 366 };

/** The earliest time a range allows. */
export function rangeStart(range: DateRange, now = new Date()): Date | undefined {
  if (range === "any") return undefined;
  return new Date(now.getTime() - DAYS[range] * 24 * 60 * 60 * 1000);
}

/** How much relevance Verified and Outdated pages get, within title matches or the rest (Phase 13 D19). */
export const VERIFIED_WEIGHT = 1.5;
export const OUTDATED_WEIGHT = 0.5;

export const VERIFICATION_FILTERS = ["verified", "needs_review", "outdated", "none"] as const;
export type VerificationFilter = (typeof VERIFICATION_FILTERS)[number];
