import { describe, expect, it } from "vitest";

import { parseEnv } from "./env";
import { assertSafeTestDatabaseUrl } from "./test-database-url";

const valid = {
  DATABASE_URL: "postgresql://user:secret-value@127.0.0.1:5433/scribehall",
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
    ["DATABASE_URL", "mysql://user@localhost/scribehall"],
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
      assertSafeTestDatabaseUrl("postgresql://u:p@127.0.0.1:5433/scribehall_test"),
    ).not.toThrow();
  });

  it.each([
    "postgresql://u:p@db.example.com/scribehall_test",
    "postgresql://u:p@127.0.0.1/scribehall",
    "postgresql://u:p@127.0.0.1/scribehall_test?host=db.example.com",
  ])("refuses %s", (url) => {
    expect(() => assertSafeTestDatabaseUrl(url)).toThrow();
  });
});
