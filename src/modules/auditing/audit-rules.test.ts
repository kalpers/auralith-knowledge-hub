import { describe, expect, it } from "vitest";

import { auditEventDefinitions } from "./audit-event-definitions";
import { AUDIT_EVENT_LABELS } from "./audit-labels";
import {
  csvCell,
  csvRow,
  decodeCursor,
  encodeCursor,
  filterParams,
  filtersUsed,
  kindOfEvent,
  parseAuditFilter,
} from "./audit-rules";

const id = "0b6f6a52-7b0e-4d1a-9a3c-0f2f8e3c1d4b";
const at = "2026-11-29T14:05:01.123456Z";

describe("event labels (Phase 17 D5)", () => {
  it.each(Object.keys(auditEventDefinitions))("%s has a label and a kind", (event) => {
    expect(AUDIT_EVENT_LABELS[event as keyof typeof AUDIT_EVENT_LABELS]).toMatch(/^[A-Z]/);
    expect(kindOfEvent(event)).toBeDefined();
  });

  it("labels nothing that isn't an event", () => {
    expect(Object.keys(AUDIT_EVENT_LABELS).sort()).toEqual(Object.keys(auditEventDefinitions).sort());
  });
});

describe("cursors", () => {
  it("round-trips a microsecond time and ID", () => {
    expect(decodeCursor(encodeCursor(at, id), "older")).toEqual({ at, id, direction: "older" });
  });

  it.each([
    undefined,
    "",
    `2026-11-29T14:05:01.123Z_${id}`,
    `${at}_not-a-uuid`,
    `${at}_${id}_extra`,
    `'; drop table audit_events; --_${id}`,
  ])("treats %j as no cursor", (value) => {
    expect(decodeCursor(value, "newer")).toBeUndefined();
  });
});

describe("filters", () => {
  const read = (values: Record<string, string>) => (name: string) => values[name];

  it("keeps the values that parse and leaves out the rest", () => {
    expect(
      parseAuditFilter(read({ from: "2026-11-01", to: "2026-13-40", kind: "pages", actor: id, target: "x", sbu: "" })),
    ).toEqual({ from: "2026-11-01", kind: "pages", actorUserId: id });
    expect(parseAuditFilter(read({ kind: "everything" }))).toEqual({});
  });

  it("names which filters were set, never their values", () => {
    expect(filtersUsed({ from: "2026-11-01", targetId: id })).toEqual(["from", "target"]);
    expect(filtersUsed({})).toEqual([]);
  });

  it("writes them back as query parameters", () => {
    expect(filterParams({ kind: "files", sbuId: id })).toEqual({
      from: "",
      to: "",
      kind: "files",
      actor: "",
      target: "",
      sbu: id,
    });
  });

  it("finds each event's kind by its domain", () => {
    expect(kindOfEvent("auth.signed-in")).toBe("sign-in");
    expect(kindOfEvent("auditing.exported")).toBe("organization");
    expect(kindOfEvent("nothing.at-all")).toBeUndefined();
  });
});

describe("CSV", () => {
  it("quotes every cell and doubles quotes", () => {
    expect(csvCell('Say "hi", then go')).toBe('"Say ""hi"", then go"');
  });

  it.each(["=SUM(A1)", "+1", "-1", "@cmd", "\tx", "\rx"])("defuses a formula in %j", (value) => {
    expect(csvCell(value)).toBe(`"'${value.replaceAll('"', '""')}"`);
  });

  it("ends rows with CRLF", () => {
    expect(csvRow(["a", "b"])).toBe('"a","b"\r\n');
  });
});
