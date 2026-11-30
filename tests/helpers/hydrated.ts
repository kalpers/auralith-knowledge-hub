import { expect, type Locator } from "@playwright/test";

/**
 * Waits until React has taken over an element the server drew, or the nearest one around it that
 * React draws (an editor's text is drawn by ProseMirror), so its handlers listen. Under `next dev`,
 * hydration can lag behind the HTML by seconds, and a key press or selection made before it does
 * nothing (Phase 18 D17).
 */
export async function hydrated(locator: Locator, timeout = 30_000): Promise<void> {
  await expect
    .poll(
      () =>
        locator.evaluate((element) => {
          for (let node: Element | null = element; node; node = node.parentElement) {
            if (Object.keys(node).some((key) => key.startsWith("__reactProps"))) return true;
          }
          return false;
        }),
      { timeout },
    )
    .toBe(true);
}
