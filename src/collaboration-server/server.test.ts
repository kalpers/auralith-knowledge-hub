import { describe, expect, it } from "vitest";

import { mayServeTestDocument } from "./server";

const development = { nodeEnv: "development", developmentFlag: true, host: "127.0.0.1" };

describe("mayServeTestDocument", () => {
  it("allows flagged development on loopback", () => {
    expect(mayServeTestDocument(development)).toBe(true);
  });

  it.each([{ nodeEnv: "production" }, { developmentFlag: false }, { host: "0.0.0.0" }])(
    "refuses %o",
    (change) => {
      expect(mayServeTestDocument({ ...development, ...change })).toBe(false);
    },
  );
});
