import { describe, expect, it } from "vitest";

import { contrast } from "@/infrastructure/color/contrast";

import { readTokens, SURFACES, token, TOKENS } from "../../tests/helpers/theme-tokens";

/** WCAG 2.2 AA (Phase 16, D10): 4.5:1 for text, 3:1 for controls, focus rings and borders that matter. */
const TEXT = 4.5;
const NON_TEXT = 3;
const CONTENT_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"];
const STATES = ["success", "warning", "danger", "info"];

type Pair = [foreground: string, background: string, minimum: number];

const pairs: Pair[] = [
  ...SURFACES.flatMap((surface): Pair[] => [
    ["color-fg", surface, TEXT],
    ["color-muted", surface, TEXT],
  ]),
  ...["color-canvas", "color-sidebar", "color-raised"].flatMap((surface): Pair[] => [
    ["color-link", surface, TEXT],
    ["color-accent", surface, TEXT],
    ["color-control", surface, NON_TEXT],
    ["color-focus", surface, NON_TEXT],
    ...STATES.map((state): Pair => [`color-${state}`, surface, TEXT]),
  ]),
  ["color-on-accent", "color-accent", TEXT],
  ["color-on-accent", "color-accent-hover", TEXT],
  ["color-fg", "color-accent-soft", TEXT],
  ["color-link", "color-accent-soft", TEXT],
  ["color-accent", "color-accent-soft", TEXT],
  ["color-focus", "color-accent-soft", NON_TEXT],
  ...STATES.flatMap((state): Pair[] => [
    [`color-${state}`, `color-${state}-soft`, TEXT],
    ["color-fg", `color-${state}-soft`, TEXT],
  ]),
  ...CONTENT_COLORS.flatMap((color): Pair[] => [
    // Colored text on the page, in code and in table headers.
    [`text-${color}`, "color-canvas", TEXT],
    [`text-${color}`, "color-sidebar", TEXT],
    // Status labels, and panels' icons.
    [`text-${color}`, `soft-${color}`, TEXT],
    // Highlights, cell colors and panels hold ordinary text.
    ["color-fg", `soft-${color}`, TEXT],
    ["color-link", `soft-${color}`, TEXT],
  ]),
];

describe("theme tokens", () => {
  it("are all read from globals.css", () => {
    expect(TOKENS.size).toBeGreaterThanOrEqual(38);
  });

  for (const mode of ["light", "dark"] as const) {
    it.each(pairs)(`${mode}: %s on %s reaches %d:1`, (foreground, background, minimum) => {
      const ratio = contrast(token(foreground)[mode], token(background)[mode]);
      expect(ratio).toBeGreaterThanOrEqual(minimum);
    });
  }

  it("catch a token below the minimum", () => {
    const broken = readTokens("--color-fg: light-dark(#aaaaaa, #e6e9e7); --color-canvas: light-dark(#ffffff, #151817);");
    const fg = broken.get("color-fg")!;
    const canvas = broken.get("color-canvas")!;
    expect(contrast(fg.light, canvas.light)).toBeLessThan(TEXT);
  });
});
