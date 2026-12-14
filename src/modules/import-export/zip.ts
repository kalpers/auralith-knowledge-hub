import { unzipSync, Zip, ZipDeflate, ZipPassThrough } from "fflate";

// Reading and writing ZIP files. Nothing here touches the disk: paths in a ZIP are only names.

export const MAX_ZIP_ENTRIES = 2_000;
export const MAX_UNPACKED_BYTES = 500 * 1024 * 1024;

export type ZipProblem = "not-a-zip" | "too-many-entries" | "too-large-unpacked" | "file-too-large";

export class ZipRefusedError extends Error {
  constructor(readonly problem: ZipProblem) {
    super(problem);
    this.name = "ZipRefusedError";
  }
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
}

/**
 * The files in a ZIP, by their path with "/" between folders. Folders, and the files macOS adds,
 * are left out. Limits are checked from the sizes the ZIP states before anything is unpacked, and
 * unpacking can't make more than was stated, so a ZIP bomb is refused without filling memory (D18).
 */
export function readZip(
  bytes: Uint8Array,
  limits: {
    fileBytes: number;
    entries?: number;
    /** Files to unpack, by name. Others are left in the ZIP and not counted. */
    only?: (name: string) => boolean;
  },
): Map<string, Uint8Array> {
  let entries = 0;
  let total = 0;
  let refused: ZipProblem | undefined;
  let unpacked: Record<string, Uint8Array>;
  try {
    unpacked = unzipSync(bytes, {
      filter: (file) => {
        if (refused || file.name.endsWith("/") || /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(file.name)) return false;
        if (limits.only && !limits.only(file.name)) return false;
        entries += 1;
        total += file.originalSize;
        if (entries > (limits.entries ?? MAX_ZIP_ENTRIES)) refused = "too-many-entries";
        else if (file.originalSize > limits.fileBytes) refused = "file-too-large";
        else if (total > MAX_UNPACKED_BYTES) refused = "too-large-unpacked";
        return !refused;
      },
    });
  } catch {
    throw new ZipRefusedError("not-a-zip");
  }
  if (refused) throw new ZipRefusedError(refused);
  const found = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(unpacked)) {
    const path = normalPath(name);
    if (path) found.set(path, data);
  }
  return found;
}

/** A path inside a ZIP without "..", "." or a leading "/". Undefined if it tries to leave. */
export function normalPath(name: string): string | undefined {
  const parts: string[] = [];
  for (const part of name.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else parts.push(part.normalize("NFC"));
  }
  return parts.length > 0 ? parts.join("/") : undefined;
}

export type ZipEntry = { path: string; data: Uint8Array | (() => AsyncIterable<Uint8Array>) };

/** Writes a ZIP as it goes, so files are never all held at once. Text is compressed, files stored. */
export async function* writeZip(entries: Iterable<ZipEntry>): AsyncGenerator<Uint8Array> {
  const ready: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else ready.push(chunk);
  });
  const drain = function* () {
    if (failure) throw failure;
    while (ready.length > 0) yield ready.shift()!;
  };
  for (const entry of entries) {
    if (entry.data instanceof Uint8Array) {
      const file = new ZipDeflate(entry.path, { level: 6 });
      zip.add(file);
      file.push(entry.data, true);
    } else {
      const file = new ZipPassThrough(entry.path);
      zip.add(file);
      for await (const chunk of entry.data()) {
        file.push(chunk);
        yield* drain();
      }
      file.push(new Uint8Array(0), true);
    }
    yield* drain();
  }
  zip.end();
  yield* drain();
}
