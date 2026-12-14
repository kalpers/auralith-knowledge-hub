import { isZip, readZip } from "@/modules/import-export/zip";

import type { IconTree } from "./icon-tree";
import { cleanSvg, MAX_SVG_BYTES, type SvgProblem } from "./svg-clean";

// Reading an uploaded icon pack: one ZIP of SVG files, as vendors ship them, or SVG files
// (Phase 22 D5). Pure work with no database, run in a worker thread.

export const MAX_PACK_ICONS = 3_000;
/** All of a pack's cleaned icons together, as stored. */
export const MAX_PACK_BYTES = 20 * 1024 * 1024;
export const MAX_ICON_NAME = 100;

export type PackUpload = { name: string; bytes: Uint8Array };
export type PackIcon = { name: string; category: string; tree: IconTree };
export type SkipReason = SvgProblem | "duplicate";
export type PackRead = { icons: PackIcon[]; skipped: { path: string; reason: SkipReason }[] };

export type PackProblem = "no-icons" | "too-many-icons" | "too-large";

export class IconPackRefusedError extends Error {
  constructor(readonly problem: PackProblem) {
    super(problem);
    this.name = "IconPackRefusedError";
  }
}

const isSvgName = (name: string) => /\.svg$/i.test(name);

/** Plain text for a name: control characters gone, spaces made single, and kept short. */
function plain(text: string): string {
  return [...text.replace(/[\p{C}]+/gu, " ").replace(/\s+/g, " ").trim()].slice(0, MAX_ICON_NAME).join("");
}

/** An icon's name from its file, and its category from the folders it is in. */
export function iconPlace(path: string): { name: string; category: string } {
  const parts = path.split("/");
  const file = parts.pop() ?? "";
  return {
    name: plain(file.replace(/\.svg$/i, "").replaceAll("_", " ")) || "Icon",
    category: plain(parts.join(" / ").replaceAll("_", " ")),
  };
}

function decode(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function readIconPack(uploads: PackUpload[]): PackRead {
  const files = new Map<string, Uint8Array>();
  for (const upload of uploads) {
    if (isZip(upload.bytes)) {
      // Pictures and documents beside the SVG files are left in the ZIP.
      const found = readZip(upload.bytes, { fileBytes: MAX_SVG_BYTES, entries: MAX_PACK_ICONS * 2, only: isSvgName });
      for (const [path, data] of found) files.set(path, data);
    } else if (isSvgName(upload.name)) {
      files.set(upload.name.split(/[\\/]/).pop()!, upload.bytes);
    }
  }
  if (files.size > MAX_PACK_ICONS) throw new IconPackRefusedError("too-many-icons");

  const icons: PackIcon[] = [];
  const skipped: PackRead["skipped"] = [];
  const seen = new Set<string>();
  let bytes = 0;
  // In the same order everywhere, whatever the server's language, so the same file is kept.
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const text = data.byteLength > MAX_SVG_BYTES ? undefined : decode(data);
    const cleaned = text === undefined ? ({ ok: false, problem: data.byteLength > MAX_SVG_BYTES ? "too-large" : "not-svg" } as const) : cleanSvg(text);
    if (!cleaned.ok) {
      skipped.push({ path, reason: cleaned.problem });
      continue;
    }
    const place = iconPlace(path);
    const key = `${place.category.toLowerCase()}\n${place.name.toLowerCase()}`;
    if (seen.has(key)) {
      skipped.push({ path, reason: "duplicate" });
      continue;
    }
    seen.add(key);
    bytes += JSON.stringify(cleaned.tree).length;
    if (bytes > MAX_PACK_BYTES) throw new IconPackRefusedError("too-large");
    icons.push({ ...place, tree: cleaned.tree });
  }
  if (icons.length === 0) throw new IconPackRefusedError("no-icons");
  return { icons, skipped };
}
