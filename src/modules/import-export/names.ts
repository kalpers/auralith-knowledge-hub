import { fileNameKey, numberedName } from "@/modules/files/file-rules";

const MAX_NAME = 100;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * A title as a file or folder name that every system accepts (D4): no path signs, control or
 * invisible characters, no dots or spaces at the ends, and no names Windows keeps for itself.
 */
export function safeName(title: string, ending = ""): string {
  let name = title
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "_")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  name = [...name].slice(0, MAX_NAME).join("").replace(/[\s.]+$/, "");
  if (name === "" || name === "_") name = "Untitled";
  if (RESERVED.test(name)) name = `_${name}`;
  return `${name}${ending}`;
}

/** Names in one folder, compared without regard to case. A repeated name gets a number. */
export class NameSet {
  private readonly taken = new Set<string>();

  constructor(reserved: string[] = []) {
    for (const name of reserved) this.taken.add(fileNameKey(name));
  }

  take(name: string): string {
    let candidate = name;
    for (let number = 2; this.taken.has(fileNameKey(candidate)); number += 1) {
      candidate = numberedName(name, number);
    }
    this.taken.add(fileNameKey(candidate));
    return candidate;
  }
}

/** A path from one file in a ZIP to another, as a relative link. */
export function relativePath(from: string, to: string): string {
  const source = from.split("/").slice(0, -1);
  const target = to.split("/");
  let shared = 0;
  while (shared < source.length && shared < target.length - 1 && source[shared] === target[shared]) shared += 1;
  const up = source.slice(shared).map(() => "..");
  return [...up, ...target.slice(shared).map(encodeURIComponent)].join("/");
}
