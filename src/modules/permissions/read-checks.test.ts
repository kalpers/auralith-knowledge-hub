import { describe, expect, it } from "vitest";

import { ReadChecks } from "./read-checks";

describe("ReadChecks", () => {
  it("loads each answer once, even when asked at the same time", async () => {
    const checks = new ReadChecks();
    let loads = 0;
    const load = async () => {
      loads += 1;
      return "answer";
    };
    await Promise.all([checks.remember("a", load), checks.remember("a", load)]);
    expect(await checks.remember("a", load)).toBe("answer");
    expect(loads).toBe(1);
    await checks.remember("b", load);
    expect(loads).toBe(2);
  });

  it("doesn't keep a failed load, so the next caller tries again", async () => {
    const checks = new ReadChecks();
    await expect(checks.remember("a", () => Promise.reject(new Error("connection lost")))).rejects.toThrow("connection lost");
    await Promise.resolve();
    expect(await checks.remember("a", async () => "answer")).toBe("answer");
  });
});
