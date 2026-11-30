import { readFileSync } from "node:fs";
import path from "node:path";

import { LOAD_FOLDER } from "../../src/config/tooling-env";
import type { DataSize } from "./load-plan";

/** What the generator built, for the driver (Phase 18 D5). Holds the run's one password. */
export type LoadPage = {
  id: string;
  spaceId: string;
  slug: string;
  ownerIndex: number;
  depth: number;
  /** Nobody in the run may view it ("sealed"), or only a group's members and the page owner. */
  hidden: null | "sealed" | { groupId: string; members: number[] };
};

export type LoadData = {
  builtAt: string;
  size: DataSize;
  password: string;
  keeperIndex: number;
  people: { id: string; email: string; index: number }[];
  sbus: { id: string; members: number[] }[];
  spaces: { id: string; sbu: number; kind: "large" | "copy-source" | "shared"; pages: number }[];
  pages: LoadPage[];
  files: { id: string; pageId: string }[];
  live: {
    spaceId: string;
    main: { id: string; slug: string };
    side: { id: string; slug: string }[];
    stress: { id: string; slug: string }[];
  };
  copyRequestId: string;
  words: readonly string[];
};

/**
 * Whether a person in the run may view a page, from how the generator granted and restricted it:
 * members of the space's SBU, and SBU 0 for the spaces shared with it. Sealed pages: nobody.
 */
export function viewRule(data: LoadData, sbusOf: (person: number) => number[]) {
  const spaces = new Map(data.spaces.map((space) => [space.id, space]));
  return (person: number, page: LoadPage): boolean => {
    const space = spaces.get(page.spaceId);
    if (!space || page.hidden === "sealed") return false;
    const mine = sbusOf(person);
    if (!mine.includes(space.sbu) && !(space.kind === "shared" && mine.includes(0))) return false;
    return page.hidden === null || page.hidden.members.includes(person);
  };
}

export function loadPaths(name = "load") {
  const root = path.join(LOAD_FOLDER, name);
  return {
    root,
    files: path.join(root, "files"),
    backup: path.join(root, "backup"),
    data: path.join(root, "data.json"),
    results: path.join(LOAD_FOLDER, "results"),
  };
}

export function readLoadData(name = "load"): LoadData {
  return JSON.parse(readFileSync(loadPaths(name).data, "utf8")) as LoadData;
}
