import type { Color } from "@/modules/pages/content-options";

/**
 * The nearest color the editor has, from #rrggbb. Undefined for black and white, and anything close
 * to them, which are ordinary text and background.
 */
export function nearestColor(hex: string, use: "text" | "background"): Color | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return undefined;
  const [red, green, blue] = match.slice(1).map((part) => parseInt(part, 16) / 255);
  const [max, min] = [Math.max(red, green, blue), Math.min(red, green, blue)];
  const lightness = (max + min) / 2;
  const range = max - min;
  if (range < 0.12) {
    const plain = use === "text" ? lightness < 0.3 || lightness > 0.85 : lightness > 0.97 || lightness < 0.3;
    return plain ? undefined : "gray";
  }
  if (use === "text" && lightness < 0.12) return undefined;

  const turn =
    max === red
      ? ((green - blue) / range + 6) % 6
      : max === green
        ? (blue - red) / range + 2
        : (red - green) / range + 4;
  const hue = turn * 60;
  if (hue < 15 || hue >= 340) return "red";
  if (hue < 40) return "orange";
  if (hue < 70) return "yellow";
  if (hue < 165) return "green";
  if (hue < 195) return "teal";
  if (hue < 255) return "blue";
  return hue < 320 ? "purple" : "red";
}
