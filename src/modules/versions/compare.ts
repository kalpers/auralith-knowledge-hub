import { diffArrays } from "diff";

import type {
  Block,
  Cell,
  Column,
  Inline,
  ListItem,
  Mark,
  PageContent,
  Row,
  Task,
} from "@/modules/pages/content";
import { MACRO_TYPES } from "@/modules/pages/content-options";

/** "formatted" means the same words with other formatting. */
export type InlineChange =
  | { kind: "same" | "added" | "removed"; nodes: Inline[] }
  | { kind: "formatted"; old: Inline[]; nodes: Inline[] };
export type LineChange = { kind: "same" | "added" | "removed"; text: string };

type Item = ListItem | Task | Column | Row | Cell;
type Node = Block | Item;
export type Change<N extends Node> =
  | { kind: "same" | "added" | "removed"; node: N }
  | {
      kind: "changed";
      old: N;
      node: N;
      /** Its own settings differ, such as a heading's level or a ticked task. */
      settings: boolean;
      inside: Inside;
    };
export type Inside =
  | { type: "inline"; parts: InlineChange[] }
  | { type: "lines"; parts: LineChange[] }
  | { type: "nodes"; parts: Change<Node>[] };

export type Comparison = {
  title: InlineChange[];
  blocks: Change<Block>[];
  changed: boolean;
  /** Some of it was too large to compare word by word, and is shown whole. */
  shortened: boolean;
};

/** Bounds the work, so two long pages can't hold up the web process. */
const BUDGET = 6_000_000;
const MAX_TOKENS = 20_000;
/** How much of a node's text is used to see whether it is another, changed. */
const SAMPLE = 600;
const ALIKE = 0.35;
const WINDOW = 8;

const words = new Intl.Segmenter(undefined, { granularity: "word" });

/** The same value gives the same text, whatever order it was written in. */
function stable(value: unknown): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stable).join()}]`;
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  entries.sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([key, item]) => `${key}:${stable(item)}`).join()}}`;
}

const marksKey = (marks: Mark[] | undefined) => (marks ?? []).map(stable).sort().join();

/** A node's own settings, without what is only a default or an identity. */
function settingsKey(node: Node): string {
  const attrs: Record<string, unknown> = { ...("attrs" in node ? node.attrs : undefined) };
  if (node.type === "taskItem") delete attrs.id;
  if (node.type === "orderedList") attrs.start ??= 1;
  // A drawing is shown whole, so its shapes and lines are part of what it is (Phase 21 D9).
  if (node.type === "canvas") attrs.content = node.content ?? [];
  return `${node.type}${stable(attrs)}`;
}

type Token = { key: string; nodes: Inline[] };

/** Words, spaces and single things in text. A word keeps its pieces of differing formatting. */
function tokensOf(nodes: readonly Inline[]): Token[] {
  const tokens: Token[] = [];
  let run: Extract<Inline, { type: "text" }>[] = [];
  const flush = () => {
    let piece = 0;
    let at = 0;
    for (const { segment } of words.segment(run.map(({ text }) => text).join(""))) {
      const token: Token = { key: `t${segment}`, nodes: [] };
      let left = segment.length;
      while (left > 0) {
        const { text, marks } = run[piece];
        const taken = text.slice(at, at + left);
        token.nodes.push({ type: "text", text: taken, ...(marks?.length && { marks }) });
        left -= taken.length;
        at += taken.length;
        if (at === text.length) {
          piece += 1;
          at = 0;
        }
      }
      tokens.push(token);
    }
    run = [];
  };
  for (const node of nodes) {
    if (node.type === "text") {
      run.push(node);
      continue;
    }
    flush();
    const key =
      node.type === "mention"
        ? `m${node.attrs.userId}`
        : node.type === "status"
          ? `s${node.attrs.label}`
          : "b";
    tokens.push({ key, nodes: [node] });
  }
  flush();
  return tokens;
}

/** How inline nodes look, however they are split. */
function inlineKey(nodes: readonly Inline[]): string {
  return mergeText(nodes)
    .map((node) =>
      node.type === "text" ? `t${marksKey(node.marks)}|${stable(node.text)}` : stable(node),
    )
    .join(";");
}

/** Joins neighboring text with the same marks. */
export function mergeText(nodes: readonly Inline[]): Inline[] {
  const merged: Inline[] = [];
  for (const node of nodes) {
    const last = merged.at(-1);
    if (
      node.type === "text" &&
      last?.type === "text" &&
      marksKey(last.marks) === marksKey(node.marks)
    ) {
      merged[merged.length - 1] = { ...last, text: last.text + node.text };
    } else {
      merged.push(node);
    }
  }
  return merged;
}

const isText = (node: Node): node is Extract<Node, { type: "paragraph" | "heading" }> =>
  node.type === "paragraph" || node.type === "heading";
/** Macros too, which are compared by their settings (D11). */
const isWhole = (node: Node) =>
  node.type === "horizontalRule" ||
  node.type === "media" ||
  node.type === "embed" ||
  node.type === "diagram" ||
  node.type === "canvas" ||
  (MACRO_TYPES as readonly string[]).includes(node.type);

function childrenOf(node: Node): Node[] {
  if (isText(node) || isWhole(node) || node.type === "codeBlock") return [];
  return ("content" in node ? node.content : undefined) as Node[] | undefined ?? [];
}

const codeOf = (node: Extract<Block, { type: "codeBlock" }>) =>
  node.content?.map(({ text }) => text).join("") ?? "";

type Step<T> = { kind: "same"; old: T; new: T } | { kind: "replaced"; old: T[]; new: T[] };

class Comparer {
  private left = BUDGET;
  shortened = false;
  private readonly known = new Map<string, number>();
  private readonly keys = new WeakMap<Node, number>();
  private readonly samples = new WeakMap<Node, Map<string, number>>();

  /** False once the budget is gone. What is left to compare is then shown whole. */
  private spend(amount: number): boolean {
    this.left -= amount;
    if (this.left <= 0) this.shortened = true;
    return this.left > 0;
  }

  /** A number that only nodes showing the same have. Each node's is worked out once. */
  private key(node: Node): number {
    const found = this.keys.get(node);
    if (found !== undefined) return found;
    const inside = isText(node)
      ? inlineKey(node.content ?? [])
      : node.type === "codeBlock"
        ? codeOf(node)
        : childrenOf(node)
            .map((child) => this.key(child))
            .join();
    const text = `${settingsKey(node)}>${inside}`;
    const key = this.known.get(text) ?? this.known.size;
    this.known.set(text, key);
    this.keys.set(node, key);
    return key;
  }

  /** Steps from one list to the other, or undefined when it would take too much work. */
  private steps<T>(
    older: readonly T[],
    newer: readonly T[],
    keyOf: (item: T) => string | number,
  ): Step<T>[] | undefined {
    const found: Step<T>[] = [];
    const replace = (from: readonly T[], to: readonly T[]) => {
      if (from.length === 0 && to.length === 0) return;
      const last = found.at(-1);
      if (last?.kind === "replaced") {
        last.old.push(...from);
        last.new.push(...to);
      } else {
        found.push({ kind: "replaced", old: [...from], new: [...to] });
      }
    };
    if (older.length === 0 || newer.length === 0) {
      replace(older, newer);
      return found;
    }
    if (!this.spend(older.length + newer.length)) return undefined;
    const maxEditLength = Math.floor(Math.sqrt(this.left / 2));
    const parts = diffArrays(older.map(keyOf), newer.map(keyOf), { maxEditLength });
    if (!parts) {
      this.spend(maxEditLength ** 2);
      return undefined;
    }
    let [i, j, edits] = [0, 0, 0];
    for (const part of parts) {
      const count = part.value.length;
      if (part.added) {
        replace([], newer.slice(j, j + count));
        j += count;
        edits += count;
      } else if (part.removed) {
        replace(older.slice(i, i + count), []);
        i += count;
        edits += count;
      } else {
        for (let step = 0; step < count; step += 1) {
          found.push({ kind: "same", old: older[i + step], new: newer[j + step] });
        }
        i += count;
        j += count;
      }
    }
    this.spend(edits ** 2);
    return found;
  }

  inline(older: readonly Inline[], newer: readonly Inline[]): InlineChange[] | undefined {
    const from = tokensOf(older);
    const to = tokensOf(newer);
    if (from.length > MAX_TOKENS || to.length > MAX_TOKENS) return undefined;
    const steps = this.steps(from, to, ({ key }) => key);
    if (!steps) return undefined;
    const changes: InlineChange[] = [];
    const add = (kind: "same" | "added" | "removed", nodes: Inline[]) => {
      const last = changes.at(-1);
      if (last && last.kind !== "formatted" && last.kind === kind) last.nodes.push(...nodes);
      else if (nodes.length > 0) changes.push({ kind, nodes: [...nodes] });
    };
    for (const step of steps) {
      if (step.kind === "replaced") {
        add("removed", step.old.flatMap(({ nodes }) => nodes));
        add("added", step.new.flatMap(({ nodes }) => nodes));
      } else if (inlineKey(step.old.nodes) === inlineKey(step.new.nodes)) {
        add("same", step.new.nodes);
      } else {
        const last = changes.at(-1);
        if (last?.kind === "formatted") {
          last.old.push(...step.old.nodes);
          last.nodes.push(...step.new.nodes);
        } else {
          changes.push({ kind: "formatted", old: [...step.old.nodes], nodes: [...step.new.nodes] });
        }
      }
    }
    return changes.map((change) =>
      change.kind === "formatted"
        ? { kind: "formatted", old: mergeText(change.old), nodes: mergeText(change.nodes) }
        : { kind: change.kind, nodes: mergeText(change.nodes) },
    );
  }

  private lines(older: string, newer: string): LineChange[] | undefined {
    const from = older.split("\n");
    const to = newer.split("\n");
    const steps = this.steps(from, to, (line) => line);
    return steps?.flatMap((step): LineChange[] =>
      step.kind === "same"
        ? [{ kind: "same", text: step.new }]
        : [
            ...step.old.map((text): LineChange => ({ kind: "removed", text })),
            ...step.new.map((text): LineChange => ({ kind: "added", text })),
          ],
    );
  }

  /** How often each pair of letters is in the start of a node's text. Works in any language. */
  private sample(node: Node): Map<string, number> {
    const found = this.samples.get(node);
    if (found) return found;
    let text = "";
    const collect = (part: Node) => {
      if (text.length >= SAMPLE) return;
      if (isText(part)) {
        for (const piece of part.content ?? []) {
          if (piece.type === "text") text += piece.text.slice(0, SAMPLE);
          else if (piece.type === "status") text += piece.attrs.label;
          else if (piece.type === "mention") text += piece.attrs.userId;
        }
      } else if (part.type === "codeBlock") {
        text += codeOf(part).slice(0, SAMPLE);
      } else {
        childrenOf(part).forEach(collect);
      }
    };
    collect(node);
    const sample = new Map<string, number>();
    const start = text.slice(0, SAMPLE);
    if (!this.spend(start.length)) return sample;
    for (let at = 0; at < start.length; at += 1) {
      const pair = start.slice(at, at + 2);
      sample.set(pair, (sample.get(pair) ?? 0) + 1);
    }
    this.samples.set(node, sample);
    return sample;
  }

  /** Whether one can be the other, changed. From 0 to 1. */
  private likeness(older: Node, newer: Node): number {
    const sameType = older.type === newer.type || (isText(older) && isText(newer));
    if (!sameType || isWhole(older)) return 0;
    const [a, b] = [this.sample(older), this.sample(newer)];
    if (!this.spend(a.size + 1)) return 0;
    let [shared, total] = [0, 0];
    for (const count of b.values()) total += count;
    for (const [pair, count] of a) {
      total += count;
      shared += Math.min(count, b.get(pair) ?? 0);
    }
    return total === 0 ? 1 : (2 * shared) / total;
  }

  private nodes(older: readonly Node[], newer: readonly Node[]): Change<Node>[] {
    const steps = this.steps(older, newer, (node) => this.key(node));
    const changes: Change<Node>[] = [];
    if (!steps) {
      this.shortened = true;
      return whole(older, newer);
    }
    for (const step of steps) {
      if (step.kind === "same") changes.push({ kind: "same", node: step.new });
      else changes.push(...this.replaced(step.old, step.new));
    }
    return changes;
  }

  /** Pairs what was changed, in order, and leaves the rest as removed or added. */
  private replaced(older: Node[], newer: Node[]): Change<Node>[] {
    const changes: Change<Node>[] = [];
    const cells = older.every(isCell) && newer.every(isCell) && older.length === newer.length;
    let next = 0;
    for (const old of older) {
      let best = -1;
      if (cells) {
        best = next;
      } else {
        let score = ALIKE;
        for (let at = next; at < Math.min(newer.length, next + WINDOW); at += 1) {
          const likeness = this.likeness(old, newer[at]);
          if (likeness > score) [best, score] = [at, likeness];
        }
      }
      if (best === -1) {
        changes.push({ kind: "removed", node: old });
        continue;
      }
      for (; next < best; next += 1) changes.push({ kind: "added", node: newer[next] });
      changes.push(...this.changed(old, newer[best]));
      next = best + 1;
    }
    for (; next < newer.length; next += 1) changes.push({ kind: "added", node: newer[next] });
    return changes;
  }

  private changed(old: Node, node: Node): Change<Node>[] {
    const inside = this.inside(old, node);
    if (!inside) {
      this.shortened = true;
      return whole([old], [node]);
    }
    return [
      { kind: "changed", old, node, settings: settingsKey(old) !== settingsKey(node), inside },
    ];
  }

  private inside(old: Node, node: Node): Inside | undefined {
    if (isText(old) && isText(node)) {
      const parts = this.inline(old.content ?? [], node.content ?? []);
      return parts && { type: "inline", parts };
    }
    if (old.type === "codeBlock" && node.type === "codeBlock") {
      const parts = this.lines(codeOf(old), codeOf(node));
      return parts && { type: "lines", parts };
    }
    return { type: "nodes", parts: this.nodes(childrenOf(old), childrenOf(node)) };
  }

  compare(older: readonly Block[], newer: readonly Block[]): Change<Block>[] {
    return this.nodes(older, newer) as Change<Block>[];
  }
}

const isCell = (node: Node) => node.type === "tableCell" || node.type === "tableHeader";

const whole = <N extends Node>(older: readonly N[], newer: readonly N[]): Change<N>[] => [
  ...older.map((node): Change<N> => ({ kind: "removed", node })),
  ...newer.map((node): Change<N> => ({ kind: "added", node })),
];

type Side = { title: string; content: PageContent };

const titleNodes = (title: string): Inline[] => [{ type: "text", text: title }];

/** What changed from an older version to a newer. Never more than a bounded amount of work. */
export function compareContent(older: Side, newer: Side): Comparison {
  const comparer = new Comparer();
  const [from, to] = [titleNodes(older.title), titleNodes(newer.title)];
  const title = comparer.inline(from, to) ?? [
    { kind: "removed", nodes: from },
    { kind: "added", nodes: to },
  ];
  const blocks = comparer.compare(older.content.content, newer.content.content);
  return {
    title,
    blocks,
    shortened: comparer.shortened,
    changed:
      title.some(({ kind }) => kind !== "same") || blocks.some(({ kind }) => kind !== "same"),
  };
}
