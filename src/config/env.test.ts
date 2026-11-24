import { describe, expect, it } from "vitest";

import { parseEnv } from "./env";
import { assertSafeTestDatabaseUrl } from "./test-database-url";

const valid = {
  DATABASE_URL: "postgresql://user:secret-value@127.0.0.1:5433/docspace",
  APP_BASE_URL: "http://127.0.0.1:3100",
};

describe("parseEnv", () => {
  it("accepts valid values and applies defaults", () => {
    expect(parseEnv(valid)).toMatchObject({ COLLAB_HOST: "127.0.0.1", COLLAB_PORT: 3101 });
  });

  it.each(["DATABASE_URL", "APP_BASE_URL"])("refuses a missing %s", (name) => {
    expect(() => parseEnv({ ...valid, [name]: undefined })).toThrow(name);
  });

  it.each([
    ["DATABASE_URL", "mysql://user@localhost/docspace"],
    ["APP_BASE_URL", "not a url"],
    ["COLLAB_PORT", "70000"],
    ["NODE_ENV", "staging"],
  ])("refuses a malformed %s", (name, value) => {
    expect(() => parseEnv({ ...valid, [name]: value })).toThrow(name);
  });

  it("never puts values in the error", () => {
    let message = "";
    try {
      parseEnv({ ...valid, DATABASE_URL: "mysql://u:secret-value@h/d" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("secret-value");
  });
});

describe("assertSafeTestDatabaseUrl", () => {
  it("accepts a loopback database ending in _test", () => {
    expect(() =>
      assertSafeTestDatabaseUrl("postgresql://u:p@127.0.0.1:5433/docspace_test"),
    ).not.toThrow();
  });

  it.each([
    "postgresql://u:p@db.example.com/docspace_test",
    "postgresql://u:p@127.0.0.1/docspace",
    "postgresql://u:p@127.0.0.1/docspace_test?host=db.example.com",
  ])("refuses %s", (url) => {
    expect(() => assertSafeTestDatabaseUrl(url)).toThrow();
  });
});
