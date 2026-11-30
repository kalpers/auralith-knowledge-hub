/**
 * The shape of the load test's data and people (Phase 18 D3, D5). Pure, so it can be unit tested
 * and so the generator and the driver agree on it.
 */

/** A small seeded generator, so every data build and run makes the same choices. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)];

/**
 * In every restricted page nobody in the run may view: its title and its text. A reader who
 * receives it anywhere has seen something hidden (D7 e).
 */
export const SEALED_MARKER = "quillfeather";

/** In every page, so search has a word that matches everything. */
export const COMMON_WORD = "handbook";

const SYLLABLES = ["ka", "lo", "mir", "sen", "ta", "vor", "ul", "ne", "pra", "dis", "ro", "fen", "qua", "bel", "tor", "ish"];

/** 400 made-up words. Search picks from them, so some are rare and some common. */
export const VOCABULARY: readonly string[] = (() => {
  const random = seeded(18);
  const words = new Set<string>();
  while (words.size < 400) {
    const length = 2 + Math.floor(random() * 2);
    words.add(Array.from({ length }, () => pick(random, SYLLABLES)).join(""));
  }
  return [...words];
})();

/**
 * Words weighted so the first ones are frequent and the last ones rare, as in real text.
 */
export function sentence(random: () => number, words: number): string {
  const chosen = Array.from({ length: words }, () => VOCABULARY[Math.floor(random() ** 2.5 * VOCABULARY.length)]);
  const text = chosen.join(" ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

export type TreeSlot = { index: number; parent: number | null; depth: 0 | 1 | 2 };

/**
 * A space's tree: about one page in 50 at the top, one in five below those, the rest a level
 * further down. 500 pages give 10, 100 and 390.
 */
export function treeSlots(count: number): TreeSlot[] {
  const top = Math.max(1, Math.round(count / 50));
  const middle = Math.min(count - top, Math.round(count / 5));
  const slots: TreeSlot[] = [];
  for (let index = 0; index < count; index += 1) {
    if (index < top) slots.push({ index, parent: null, depth: 0 });
    else if (index < top + middle) slots.push({ index, parent: (index - top) % top, depth: 1 });
    else slots.push({ index, parent: middle === 0 ? (index - top) % top : top + ((index - top - middle) % middle), depth: middle === 0 ? 1 : 2 });
  }
  return slots;
}

/** Spreads `total` over `parts` as evenly as whole numbers allow. */
export function spread(total: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, index) => Math.floor(total / parts) + (index < total % parts ? 1 : 0));
}

export const SBU_COUNT = 5;
export const LARGE_SPACES = 16;
export const LARGE_SPACES_BY_SBU = [4, 3, 3, 3, 3] as const;

export type DataSize = {
  /** Every page, with the 2,000-page space to copy and the live pages. */
  pages: number;
  people: number;
};

export const FULL_SIZE: DataSize = { pages: 10_000, people: 200 };

/** How the pages and other content are divided (D5). */
export function sizes(size: DataSize) {
  const copySource = Math.round(size.pages / 5);
  const large = size.pages - copySource;
  return {
    largeSpacePages: spread(large, LARGE_SPACES),
    copySourcePages: copySource,
    sharedSpacePages: 5,
    /** Half restricted to a group and the page's owner, half sealed. */
    groupRestricted: Math.round(size.pages / 20),
    sealed: Math.round(size.pages / 20),
    comments: size.pages * 5,
    files: Math.round(size.pages / 2),
    groupsPerSbu: 4,
  };
}

/** Each person's SBUs: one by number, and every fourth person a second (D5). */
export function sbusOf(person: number): number[] {
  const first = person % SBU_COUNT;
  return person % 4 === 3 ? [first, (first + 1) % SBU_COUNT] : [first];
}

/** The admin of SBU n is person n. */
export const sbuAdmin = (sbu: number) => sbu;

/**
 * Who does what in a run of `steady` people, plus `stress` more for the step beyond (D3, D9).
 * Browser people include the five SBU admins.
 */
export function roles(steady: number, stress: number) {
  const scale = steady / 100;
  const count = (value: number) => Math.max(1, Math.round(value * scale));
  const browsers = Math.min(10, count(10));
  const mainEditors = Math.min(12, Math.max(2, count(12)));
  const sideEditors = count(18);
  const range = (start: number, length: number) => Array.from({ length }, (_, index) => start + index);
  let next = 0;
  const take = (length: number) => {
    const taken = range(next, length);
    next += length;
    return taken;
  };
  const result = {
    browsers: take(browsers),
    mainEditors: take(mainEditors),
    sideEditors: take(sideEditors),
    readers: [] as number[],
    stressEditors: [] as number[],
    stressReaders: [] as number[],
  };
  result.readers = take(Math.max(0, steady - next));
  const stressEditors = Math.min(stress, Math.round(stress * 0.24));
  result.stressEditors = take(stressEditors);
  result.stressReaders = take(stress - stressEditors);
  return result;
}

/** Six side pages of three editors at full size, fewer when smaller. */
export const SIDE_PAGES = 6;

/** The main editor removed from the space part way through (D3). Never in SBU 0, so the grant was their only access. */
export function removedEditor(mainEditors: number[]): number {
  const found = mainEditors.find((person) => !sbusOf(person).includes(0));
  if (found === undefined) throw new Error("Every main editor is in SBU 0");
  return found;
}

/** A person's address, as the Phase 19 proxy would report it (D4). */
export const addressOf = (person: number) => `10.18.${Math.floor(person / 250)}.${(person % 250) + 1}`;

export const emailOf = (person: number) => `load-${String(person).padStart(3, "0")}@example.com`;

const FIRST = ["Ada", "Ben", "Chen", "Dara", "Eli", "Fatima", "Gus", "Hana", "Ivo", "Jun", "Kemal", "Lena", "Mateo", "Nia", "Omar", "Priya", "Quinn", "Rosa", "Sami", "Tove"];
const LAST = ["Abara", "Brandt", "Costa", "Diaz", "Engel", "Foster", "Grant", "Haddad", "Ito", "Jensen", "Kowal", "Lund", "Moreau", "Novak", "Okafor", "Park", "Quist", "Rossi", "Silva", "Tanaka"];

/** Names with many repeated initials, as 4.2 allows for. */
export const nameOf = (person: number) => `${FIRST[person % FIRST.length]} ${LAST[Math.floor(person / FIRST.length) % LAST.length]}`;
