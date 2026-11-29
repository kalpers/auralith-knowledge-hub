import { loadEnvConfig } from "@next/env";

import { getEnv, parseEnv } from "./env";
import { assertSafeTestDatabaseUrl } from "./test-database-url";

/** Loads .env for processes Next.js does not start. */
export function loadLocalEnv(): void {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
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
