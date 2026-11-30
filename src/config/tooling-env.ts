import path from "node:path";

import { loadEnvConfig } from "@next/env";

import { getEnv, parseEnv } from "./env";
import { assertSafeTestDatabaseUrl } from "./test-database-url";

/** Loads .env for processes Next.js does not start. */
export function loadLocalEnv(): void {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
}

/** The host next dev must accept besides 127.0.0.1 when .env gives the site a network address. */
export function devOriginHosts(): string[] {
  const value = process.env.APP_BASE_URL;
  if (!value || !URL.canParse(value)) return [];
  const { hostname } = new URL(value);
  return hostname === "127.0.0.1" ? [] : [hostname];
}

export function isCi(): boolean {
  return Boolean(process.env.CI);
}

/** Where browser tests save screenshots for a review, if anywhere (Phase 16, D21). */
export function screenshotFolder(): string | undefined {
  return process.env.SCREENSHOT_DIR || undefined;
}

/** The validated test database URL. Throws unless it is safe to use for tests. */
export function requireTestDatabaseUrl(): string {
  // Not cached, so switchToTestDatabase can still change DATABASE_URL.
  const url = parseEnv(process.env).TEST_DATABASE_URL;

  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set");
  }

  assertSafeTestDatabaseUrl(url);
  return url;
}

/**
 * The owner's URL for the test database, used to recreate it, migrate it and inject faults in
 * tests. The same database as TEST_DATABASE_URL, under a different role.
 */
export function requireTestMigrationDatabaseUrl(): string {
  const env = parseEnv(process.env);
  const url = env.TEST_MIGRATION_DATABASE_URL;
  if (!url) throw new Error("TEST_MIGRATION_DATABASE_URL is not set");
  assertSafeTestDatabaseUrl(url);
  const owner = new URL(url);
  const runtime = new URL(requireTestDatabaseUrl());
  if (owner.host !== runtime.host || owner.pathname !== runtime.pathname) {
    throw new Error("TEST_MIGRATION_DATABASE_URL must name the same database as TEST_DATABASE_URL");
  }
  return url;
}

/** The role that owns the schema, for migrations, db:roles, seeds and backups (Phase 17 D18). */
export function requireMigrationDatabaseUrl(): string {
  const url = getEnv().MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is not set");
  return url;
}

/** pg_dump or pg_restore, from POSTGRES_BIN_DIR or PATH (Phase 17 D24). */
export function postgresTool(name: "pg_dump" | "pg_restore"): string {
  const folder = getEnv().POSTGRES_BIN_DIR;
  const file = process.platform === "win32" ? `${name}.exe` : name;
  return folder ? path.join(folder, file) : file;
}

/** Points this process at the test database. Must run before the first getEnv(). */
export function switchToTestDatabase(): void {
  const url = requireTestDatabaseUrl();
  process.env.DATABASE_URL = url;

  if (getEnv().DATABASE_URL !== url) {
    throw new Error("Configuration was read before switching to the test database");
  }
}

/** The environment for a child process that uses the test database. */
export function testWebProcessEnv(mode: "dev" | "start"): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: mode === "start" ? "production" : "development",
    DATABASE_URL: requireTestDatabaseUrl(),
    // Browser tests hand links over, and must never send real email.
    SMTP_HOST: "",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    FILE_STORAGE: "disk",
    FILE_DIRECTORY: ".local/test-files",
    CLAMAV_HOST: "",
    // The suite signs in hundreds of times from one address (Phase 17 D14).
    RATE_LIMITS: "off",
    // Browser tests run on this machine, whatever address .env gives the site.
    APP_BASE_URL: "http://127.0.0.1:3100",
    COLLAB_HOST: "127.0.0.1",
    COLLAB_PUBLIC_URL: "ws://127.0.0.1:3101",
    COLLAB_INTERNAL_URL: "http://127.0.0.1:3101",
  };
}

/** Where the load test keeps its data, backup and results (Phase 18 D5, D8). Ignored by git. */
export const LOAD_FOLDER = ".local/load";

/**
 * Refuses anything but the load test's own database: on loopback and named `…_load_test`, so
 * the load tools can never reach a real installation or the shared test database (Phase 18 D18).
 */
export function assertLoadDatabaseUrl(value: string): void {
  assertSafeTestDatabaseUrl(value);
  if (!/_load(_[a-z0-9]+)?_test$/.test(new URL(value).pathname)) {
    throw new Error("The load database name must end in _load_test");
  }
}

/** Refuses an app address that isn't on this machine (Phase 18 D18). */
export function assertLoopbackAppUrl(value: string): void {
  const { hostname } = new URL(value);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
    throw new Error("The load test only runs against an app on this machine");
  }
}

type LoadTarget = { ownerUrl: string; runtimeUrl: string; fileDirectory: string };

/** The settings every process of a load run shares. Email and virus scanning are off. */
function loadSettings(target: LoadTarget): Record<string, string> {
  assertLoadDatabaseUrl(target.runtimeUrl);
  assertLoadDatabaseUrl(target.ownerUrl);
  return {
    DATABASE_URL: target.runtimeUrl,
    MIGRATION_DATABASE_URL: target.ownerUrl,
    FILE_STORAGE: "disk",
    FILE_DIRECTORY: target.fileDirectory,
    SMTP_HOST: "",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    CLAMAV_HOST: "",
  };
}

/** Points this process at a load database and its files. Must run before the first getEnv(). */
export function switchToLoadDatabase(target: LoadTarget): void {
  Object.assign(process.env, loadSettings(target));
  if (getEnv().DATABASE_URL !== target.runtimeUrl) {
    throw new Error("Configuration was read before switching to the load database");
  }
}

/**
 * The production build and collaboration process for a load run. Rate limits stay on, and one
 * proxy is trusted, so each simulated person is counted at their own address (Phase 18 D4).
 */
export function loadProcessEnv(target: LoadTarget): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...loadSettings(target),
    NODE_ENV: "production",
    RATE_LIMITS: "on",
    TRUSTED_PROXY_HOPS: "1",
  };
}

/** The S3 gateway that tests use. Its keys are in docker-compose.yml, and work nowhere else. */
export function testS3Settings() {
  return {
    type: "s3" as const,
    bucket: "scribehall-test",
    region: "us-east-1",
    endpoint: getEnv().TEST_S3_ENDPOINT,
    credentials: { accessKeyId: "scribehall", secretAccessKey: "local_test_only" },
  };
}

/** A real ClamAV, when one is running for the test that needs it. */
export function testClamav(): { host: string; port: number } | undefined {
  const port = Number(process.env.TEST_CLAMAV_PORT);
  return port ? { host: "127.0.0.1", port } : undefined;
}

/** The environment for pg_dump and pg_restore: this process's, plus what is given. */
export function toolEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...process.env, ...extra };
}
