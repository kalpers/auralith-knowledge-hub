import { describe, expect, it } from "vitest";

import {
  ARCHIVED_PERMISSIONS,
  GRANTABLE_PERMISSIONS,
  IMPLIED_PERMISSIONS,
  mayHold,
  type GrantablePermission,
  type SpacePrincipal,
} from "./space-permissions";

const sbuSpace = { type: "sbu", sbuId: "own", ownerUserId: null } as const;
const personal = { type: "personal", sbuId: null, ownerUserId: "owner" } as const;
const all: GrantablePermission[] = [...GRANTABLE_PERMISSIONS];
const set = (...names: string[]) =>
  new Set(names.map((name) => `space.${name}` as GrantablePermission));

it("gives view with every permission, and comment apart from edit", () => {
  for (const permission of GRANTABLE_PERMISSIONS) {
    expect(IMPLIED_PERMISSIONS[permission]).toContain("space.view");
  }
  expect(IMPLIED_PERMISSIONS["space.edit"]).not.toContain("space.comment");
  expect(IMPLIED_PERMISSIONS["space.administer"]).toEqual([...all, "space.remove-access", "space.manage-templates"]);
  expect(ARCHIVED_PERMISSIONS).not.toContain("space.edit");
});

describe("mayHold", () => {
  const people: SpacePrincipal[] = [
    { type: "user", id: "u" },
    { type: "group", id: "g" },
    { type: "sbu", id: "own" },
  ];

  it("allows anything with view for people, groups and the owning SBU", () => {
    for (const principal of people) {
      expect(mayHold(sbuSpace, principal, new Set(all))).toBe(true);
      expect(mayHold(sbuSpace, principal, set("edit"))).toBe(false);
    }
  });

  it.each([
    [["view"], true],
    [["view", "comment"], true],
    [["view", "comment", "edit"], true],
    [["view", "edit"], false],
    [["view", "comment", "edit", "delete"], false],
    [["view", "export"], false],
    [["view", "administer"], false],
  ])("limits another SBU: %j is %s", (names, allowed) => {
    expect(mayHold(sbuSpace, { type: "sbu", id: "other" }, set(...names))).toBe(allowed);
  });

  it("gives everyone view only, and only in SBU spaces", () => {
    expect(mayHold(sbuSpace, { type: "everyone" }, set("view"))).toBe(true);
    expect(mayHold(sbuSpace, { type: "everyone" }, set("view", "comment"))).toBe(false);
    expect(mayHold(personal, { type: "everyone" }, set("view"))).toBe(false);
  });

  it("never shares administering a personal space, nor grants to its owner", () => {
    for (const principal of people) {
      expect(mayHold(personal, principal, new Set(all))).toBe(false);
      expect(mayHold(personal, principal, new Set(all.slice(0, -1)))).toBe(true);
    }
    expect(mayHold(personal, { type: "user", id: "owner" }, set("view"))).toBe(false);
  });

  it("always allows removal", () => {
    expect(mayHold(personal, { type: "everyone" }, new Set())).toBe(true);
  });
});
