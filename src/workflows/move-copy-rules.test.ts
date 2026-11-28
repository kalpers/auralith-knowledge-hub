import { describe, expect, it } from "vitest";

import { nextStatus } from "@/modules/spaces/space-request-rules";
import { SPACE_REQUEST_STATUSES } from "@/db/schema/space-requests";

import { planSpaceCopy } from "./copy-rules";
import { findTitleClashes } from "./move-rules";

describe("title clashes on a move to another space (D10)", () => {
  const tree = [
    { id: "a", title: "Overview" },
    { id: "b", title: "Setup" },
    { id: "c", title: "Notes" },
  ];

  it("lists pages whose slug is taken there", () => {
    expect(findTitleClashes(tree, new Set(["setup"]))).toEqual([{ id: "b", title: "Setup" }]);
  });

  it("compares slugs, so case and punctuation don't help", () => {
    expect(findTitleClashes([{ id: "a", title: "Set-up!" }], new Set(["set-up"]))).toEqual([
      { id: "a", title: "Set-up!" },
    ]);
  });

  it("accepts a new title that is free", () => {
    const renamed = tree.map((page) => (page.id === "b" ? { ...page, newTitle: "Setup guide" } : page));
    expect(findTitleClashes(renamed, new Set(["setup"]))).toEqual([]);
  });

  it("refuses a new title that is also taken, showing the new title", () => {
    const renamed = [{ id: "b", title: "Setup", newTitle: "Install" }];
    expect(findTitleClashes(renamed, new Set(["setup", "install"]))).toEqual([{ id: "b", title: "Install" }]);
  });

  it("refuses two moved pages that would end up with the same title", () => {
    const renamed = tree.map((page) => (page.id === "c" ? { ...page, newTitle: "overview" } : page));
    expect(findTitleClashes(renamed, new Set()).map(({ id }) => id)).toEqual(["a", "c"]);
  });

  it("handles titles in any language (2.12)", () => {
    expect(findTitleClashes([{ id: "a", title: "Übersicht" }], new Set(["übersicht"]))).toHaveLength(1);
    expect(findTitleClashes([{ id: "a", title: "概要" }], new Set(["概要2"]))).toEqual([]);
  });
});

describe("planning a space copy (D22)", () => {
  const page = (id: string, parentId: string | null) => ({ id, parentId });

  it("puts parents before children, in order", () => {
    const visible = [page("child", "top"), page("top", null), page("second", null), page("grandchild", "child")];
    expect(planSpaceCopy(visible).map(({ id }) => id)).toEqual(["top", "second", "child", "grandchild"]);
  });

  it("leaves out everything below a page that isn't visible", () => {
    const visible = [page("top", null), page("under-hidden", "hidden"), page("deeper", "under-hidden")];
    expect(planSpaceCopy(visible).map(({ id }) => id)).toEqual(["top"]);
  });

  it("copies nothing from an empty space", () => {
    expect(planSpaceCopy([])).toEqual([]);
  });
});

describe("space request steps (D16, D21)", () => {
  const move = (status: (typeof SPACE_REQUEST_STATUSES)[number]) => ({ kind: "move" as const, status });
  const copy = (status: (typeof SPACE_REQUEST_STATUSES)[number]) => ({ kind: "copy" as const, status });

  it("takes a move through the target SBU, then an organization admin", () => {
    expect(nextStatus(move("waiting-target"), "approve")).toBe("waiting-organization");
    expect(nextStatus(move("waiting-organization"), "carry-out")).toBe("done");
  });

  it("never carries out a move the target SBU hasn't approved", () => {
    expect(nextStatus(move("waiting-target"), "carry-out")).toBeNull();
    expect(nextStatus(move("waiting-organization"), "approve")).toBeNull();
    expect(nextStatus(move("waiting-target"), "accept")).toBeNull();
  });

  it("takes a copy through the target SBU only", () => {
    expect(nextStatus(copy("waiting-target"), "accept")).toBe("done");
    expect(nextStatus(copy("waiting-target"), "approve")).toBeNull();
    expect(nextStatus(copy("waiting-target"), "carry-out")).toBeNull();
  });

  it("lets an open request be declined or cancelled", () => {
    for (const request of [move("waiting-target"), move("waiting-organization"), copy("waiting-target")]) {
      expect(nextStatus(request, "decline")).toBe("declined");
      expect(nextStatus(request, "cancel")).toBe("cancelled");
    }
  });

  it("changes nothing once a request is closed", () => {
    for (const status of ["done", "declined", "cancelled"] as const) {
      for (const step of ["approve", "accept", "carry-out", "decline", "cancel"] as const) {
        expect(nextStatus(move(status), step)).toBeNull();
        expect(nextStatus(copy(status), step)).toBeNull();
      }
    }
  });
});
