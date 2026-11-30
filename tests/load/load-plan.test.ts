import { describe, expect, it } from "vitest";

import { assertLoadDatabaseUrl, assertLoopbackAppUrl } from "../../src/config/tooling-env";
import { FULL_SIZE, addressOf, nameOf, removedEditor, roles, sbusOf, seeded, sizes, spread, treeSlots } from "./load-plan";

describe("the load data", () => {
  it("has the Phase 11 size", () => {
    const shape = sizes(FULL_SIZE);
    expect(shape.largeSpacePages.reduce((sum, count) => sum + count, 0) + shape.copySourcePages).toBe(10_000);
    expect(shape.largeSpacePages).toHaveLength(16);
    expect(shape.largeSpacePages.every((count) => count === 500)).toBe(true);
    expect(shape.copySourcePages).toBe(2_000);
    expect(shape.groupRestricted + shape.sealed).toBe(1_000);
    expect(shape.comments).toBe(50_000);
    expect(shape.files).toBe(5_000);
  });

  it("builds trees of three levels, parents first", () => {
    const slots = treeSlots(500);
    expect(slots.filter((slot) => slot.depth === 0)).toHaveLength(10);
    expect(slots.filter((slot) => slot.depth === 1)).toHaveLength(100);
    expect(slots.filter((slot) => slot.depth === 2)).toHaveLength(390);
    for (const slot of slots) {
      if (slot.parent !== null) {
        expect(slot.parent).toBeLessThan(slot.index);
        expect(slots[slot.parent].depth).toBe(slot.depth - 1);
      }
    }
    expect(treeSlots(2).map((slot) => slot.depth)).toEqual([0, 1]);
  });

  it("spreads whole numbers evenly", () => {
    expect(spread(10, 4)).toEqual([3, 3, 2, 2]);
  });

  it("repeats the same choices from the same seed", () => {
    const [first, second] = [seeded(5), seeded(5)];
    expect([first(), first()]).toEqual([second(), second()]);
  });

  it("gives 200 people different names and addresses", () => {
    const people = Array.from({ length: 200 }, (_, person) => person);
    expect(new Set(people.map(nameOf)).size).toBe(200);
    expect(new Set(people.map(addressOf)).size).toBe(200);
    expect(people.every((person) => sbusOf(person).length >= 1)).toBe(true);
  });
});

describe("roles in a run", () => {
  it("splits 100 people as D3 says, and 100 more for the step beyond", () => {
    const split = roles(100, 100);
    expect(split.browsers).toHaveLength(10);
    expect(split.mainEditors).toHaveLength(12);
    expect(split.sideEditors).toHaveLength(18);
    expect(split.readers).toHaveLength(60);
    expect(split.stressEditors).toHaveLength(24);
    expect(split.stressReaders).toHaveLength(76);
    const everyone = Object.values(split).flat();
    expect(new Set(everyone).size).toBe(200);
    expect(Math.max(...everyone)).toBe(199);
  });

  it("removes an editor whose grant is their only access to the live space", () => {
    expect(sbusOf(removedEditor(roles(100, 0).mainEditors))).not.toContain(0);
  });
});

describe("guards", () => {
  it("refuses anything but the load database", () => {
    expect(() => assertLoadDatabaseUrl("postgresql://a:b@127.0.0.1:5433/scribehall_load_test")).not.toThrow();
    expect(() => assertLoadDatabaseUrl("postgresql://a:b@127.0.0.1:5433/scribehall_load_gen_test")).not.toThrow();
    expect(() => assertLoadDatabaseUrl("postgresql://a:b@127.0.0.1:5433/scribehall_test")).toThrow();
    expect(() => assertLoadDatabaseUrl("postgresql://a:b@127.0.0.1:5433/scribehall")).toThrow();
    expect(() => assertLoadDatabaseUrl("postgresql://a:b@db.example.com/scribehall_load_test")).toThrow();
  });

  it("refuses an app that isn't on this machine", () => {
    expect(() => assertLoopbackAppUrl("http://127.0.0.1:3100")).not.toThrow();
    expect(() => assertLoopbackAppUrl("https://docs.example.com")).toThrow();
  });
});
