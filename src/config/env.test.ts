import { describe, expect, it } from "vitest";

import { parseEnv } from "./env";
import { assertSafeTestDatabaseUrl } from "./test-database-url";

const valid = {
  DATABASE_URL: "postgresql://user:secret-value@127.0.0.1:5433/scribehall",
  APP_BASE_URL: "http://127.0.0.1:3100",
  APP_SECRET: Buffer.alloc(32, 1).toString("base64"),
  FILE_DIRECTORY: "/srv/files",
};

describe("parseEnv", () => {
  it("accepts valid values and applies defaults", () => {
    expect(parseEnv(valid)).toMatchObject({ COLLAB_HOST: "127.0.0.1", COLLAB_PORT: 3101 });
  });

  it.each(["DATABASE_URL", "APP_BASE_URL", "APP_SECRET"])("refuses a missing %s", (name) => {
    expect(() => parseEnv({ ...valid, [name]: undefined })).toThrow(name);
  });

  it.each([
    ["DATABASE_URL", "mysql://user@localhost/scribehall"],
    ["APP_BASE_URL", "not a url"],
    ["COLLAB_PORT", "70000"],
    ["COLLAB_PUBLIC_URL", "http://127.0.0.1:3101"],
    ["NODE_ENV", "staging"],
    ["APP_SECRET", "change_me"],
    ["APP_SECRET", Buffer.alloc(31).toString("base64")],
    ["SMTP_SECURE", "maybe"],
  ])("refuses a malformed %s", (name, value) => {
    expect(() => parseEnv({ ...valid, [name]: value })).toThrow(name);
  });

  it("treats empty SMTP values as email off", () => {
    const env = parseEnv({ ...valid, SMTP_HOST: "", SMTP_PORT: "", SMTP_SECURE: "" });
    expect(env).toMatchObject({ SMTP_HOST: undefined, SMTP_PORT: 587, SMTP_SECURE: "false" });
  });

  it.each([
    [{ SMTP_HOST: "mail.example.com" }, "SMTP_FROM"],
    [{ SMTP_USER: "user" }, "SMTP_PASSWORD"],
  ])("refuses incomplete SMTP settings %j", (values, name) => {
    expect(() => parseEnv({ ...valid, ...values })).toThrow(name);
  });

  it.each([
    [{ FILE_DIRECTORY: "" }, "FILE_DIRECTORY"],
    [{ FILE_DIRECTORY: "public/files" }, "FILE_DIRECTORY"],
    [{ FILE_DIRECTORY: ".next" }, "FILE_DIRECTORY"],
    [{ FILE_DIRECTORY: "." }, "FILE_DIRECTORY"],
    [{ FILE_DIRECTORY: ".." }, "FILE_DIRECTORY"],
    [{ FILE_STORAGE: "ftp" }, "FILE_STORAGE"],
    [{ FILE_STORAGE: "s3", S3_REGION: "us-east-1" }, "S3_BUCKET"],
    [{ FILE_STORAGE: "s3", S3_BUCKET: "files" }, "S3_REGION"],
    [{ S3_ACCESS_KEY_ID: "id" }, "S3_SECRET_ACCESS_KEY"],
    [{ S3_ENDPOINT: "nowhere" }, "S3_ENDPOINT"],
    [{ CLAMAV_HOST: "scanner", CLAMAV_PORT: "0" }, "CLAMAV_PORT"],
  ])("refuses file settings %j", (values, name) => {
    expect(() => parseEnv({ ...valid, ...values })).toThrow(name);
  });

  it("accepts S3 without a folder, endpoint or keys", () => {
    const env = parseEnv({ ...valid, FILE_STORAGE: "s3", FILE_DIRECTORY: "", S3_BUCKET: "files", S3_REGION: "us-east-1", S3_ENDPOINT: "" });
    expect([env.S3_ENDPOINT, env.S3_ACCESS_KEY_ID, env.CLAMAV_HOST]).toEqual([undefined, undefined, undefined]);
  });

  it("needs secure live editing on a secure site", () => {
    const site = { ...valid, APP_BASE_URL: "https://docs.example.com" };
    expect(() => parseEnv(site)).toThrow("COLLAB_PUBLIC_URL");
    expect(() => parseEnv({ ...site, COLLAB_PUBLIC_URL: "wss://docs.example.com" })).not.toThrow();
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

describe("Phase 17 settings", () => {
  it("defaults to no trusted proxy and limits on", () => {
    expect(parseEnv(valid)).toMatchObject({ TRUSTED_PROXY_HOPS: 0, RATE_LIMITS: "on" });
  });

  it.each(["-1", "6", "1.5", "two"])("refuses TRUSTED_PROXY_HOPS=%s", (value) => {
    expect(() => parseEnv({ ...valid, TRUSTED_PROXY_HOPS: value })).toThrow("TRUSTED_PROXY_HOPS");
  });

  it("lets rate limits be off only on loopback (D14)", () => {
    expect(parseEnv({ ...valid, RATE_LIMITS: "off" }).RATE_LIMITS).toBe("off");
    expect(() =>
      parseEnv({ ...valid, RATE_LIMITS: "off", APP_BASE_URL: "https://docs.example.org", COLLAB_PUBLIC_URL: "wss://live.example.org" }),
    ).toThrow("RATE_LIMITS");
  });

  it("checks the owner's URL is a database URL", () => {
    expect(() => parseEnv({ ...valid, MIGRATION_DATABASE_URL: "mysql://x@y/z" })).toThrow("MIGRATION_DATABASE_URL");
    expect(parseEnv({ ...valid, MIGRATION_DATABASE_URL: "" }).MIGRATION_DATABASE_URL).toBeUndefined();
  });
});
