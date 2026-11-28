import { z } from "zod";

export const MAX_FILE_NAME = 200;
export const MAX_FILES_PER_PAGE = 500;
export const MAX_UPLOADS_AT_ONCE = 5;
export const FILE_TRASH_DAYS = 90;
export const UNKNOWN_KIND = "application/octet-stream";
export const TEXT_KIND = "text/plain";
export const PDF_KIND = "application/pdf";

/** The only kinds ever sent as themselves. Everything else only downloads. */
const IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"] as const;
const VIDEOS = ["video/mp4", "video/webm"] as const;
const AUDIO = ["audio/mpeg", "audio/ogg", "audio/wav"] as const;

export type Preview = "image" | "video" | "audio" | "pdf" | "text" | "none";

/** How a kind is shown. */
export function previewOf(kind: string): Preview {
  const among = (kinds: readonly string[]) => kinds.includes(kind);
  if (among(IMAGES)) return "image";
  if (among(VIDEOS)) return "video";
  if (among(AUDIO)) return "audio";
  if (kind === PDF_KIND) return "pdf";
  return kind === TEXT_KIND ? "text" : "none";
}

const opensInBrowser = (kind: string) => ["image", "video", "audio"].includes(previewOf(kind));

/** Without paths or control characters. Characters that don't show or turn text around are removed. */
export const fileNameInput = z
  .string()
  .transform((value) => value.normalize("NFC").replace(/\p{Cf}/gu, "").trim())
  .refine(
    (value) =>
      value !== "" &&
      value !== "." &&
      value !== ".." &&
      [...value].length <= MAX_FILE_NAME &&
      value.isWellFormed() &&
      !/[\\/\p{Cc}\p{Zl}\p{Zp}]/u.test(value),
  );

/** Names are compared without regard to case. */
export function fileNameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase();
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};

/** For pasted images, which browsers all give the same name. */
export function generatedName(kind: string, random: string = crypto.randomUUID()): string {
  const [, ending] = Object.entries(EXTENSIONS).find(([name]) => name === kind) ?? [];
  return `pasted-${random.slice(0, 8)}${ending ? `.${ending}` : ""}`;
}

/** "name (2).txt", short enough to be a name. */
export function numberedName(name: string, number: number): string {
  const dot = name.lastIndexOf(".");
  const ending = dot > 0 && name.length - dot <= 20 ? name.slice(dot) : "";
  const suffix = ` (${number})${ending}`;
  const base = [...name.slice(0, name.length - ending.length)];
  return `${base.slice(0, MAX_FILE_NAME - [...suffix].length).join("")}${suffix}`;
}

/** A single part of a file. "unsatisfiable" is past its end. Undefined sends all of it. */
export function readRange(
  header: string | null,
  size: number,
): { start: number; end: number } | "unsatisfiable" | undefined {
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header ?? "");
  // Anything else, such as several parts at once, may be ignored.
  if (!match || (match[1] === "" && match[2] === "")) return undefined;
  if (match[1] === "") {
    const length = Math.min(Number(match[2]), size);
    return length === 0 ? "unsatisfiable" : { start: size - length, end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (match[2] !== "" && Number(match[2]) < start) return undefined;
  return start >= size ? "unsatisfiable" : { start, end };
}

/** A filename that can't add another header or escape its quotes. */
export function dispositionName(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/**
 * Headers for any answer about a file. A kind not on the list is never named, so a browser has
 * nothing to run, and the content policy would stop it if it tried.
 */
export function fileHeaders(
  file: { name: string; kind: string; objectId: string },
  download: boolean,
): Record<string, string> {
  const inline = opensInBrowser(file.kind);
  return {
    "Content-Type": inline ? file.kind : UNKNOWN_KIND,
    "Content-Disposition": `${inline && !download ? "inline" : "attachment"}; ${dispositionName(file.name)}`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    // Kept by this browser only, and asked about each time, so losing access takes effect at once.
    "Cache-Control": "private, no-cache",
    ETag: `"${file.objectId}"`,
    "Accept-Ranges": "bytes",
  };
}
