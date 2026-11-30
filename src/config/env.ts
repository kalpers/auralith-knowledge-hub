import path from "node:path";

import { z } from "zod";

const postgresUrl = z.url({
  protocol: /^postgres(ql)?$/,
  error: "must be a postgres:// or postgresql:// URL",
});
const httpUrl = z.url({
  protocol: /^https?$/,
  error: "must be an http:// or https:// URL",
});

const wsUrl = z.url({
  protocol: /^wss?$/,
  error: "must be a ws:// or wss:// URL",
});

const optionalText = z.preprocess((value) => (value === "" ? undefined : value), z.string().optional());

/** Files are never where Next.js serves from, nor the whole project, which holds those folders. */
function isServedFolder(directory: string): boolean {
  const project = process.cwd();
  const target = path.resolve(/*turbopackIgnore: true*/ project, directory);
  const inside = (folder: string, holder: string) => {
    const relative = path.relative(holder, folder);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };
  return (
    inside(project, target) ||
    ["public", ".next", "src"].some((name) =>
      inside(target, path.join(/*turbopackIgnore: true*/ project, name)),
    )
  );
}

export function isLoopbackUrl(value: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname);
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"], {
      error: "must be one of development, test, production",
    })
    .default("development"),
  // The runtime role (Phase 17 D18): no DDL, and audit rows can only be read and added.
  DATABASE_URL: postgresUrl,
  // The role that owns the schema. Only migrations, db:roles, seeds and backups read it.
  MIGRATION_DATABASE_URL: z.preprocess((value) => (value === "" ? undefined : value), postgresUrl.optional()),
  // Only test tooling reads these.
  TEST_DATABASE_URL: postgresUrl.optional(),
  TEST_MIGRATION_DATABASE_URL: postgresUrl.optional(),
  // How many proxies in front of the web process add to X-Forwarded-For (Phase 17 D13).
  TRUSTED_PROXY_HOPS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number({ error: "must be a whole number from 0 to 5" }).int({ error: "must be a whole number from 0 to 5" }).min(0, { error: "must be a whole number from 0 to 5" }).max(5, { error: "must be a whole number from 0 to 5" }).default(0),
  ),
  // Only browser tests turn limits off, and only on loopback (Phase 17 D14).
  RATE_LIMITS: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["on", "off"], { error: "must be on or off" }).default("on")),
  // Where pg_dump and pg_restore are, if not on PATH (Phase 17 D24).
  POSTGRES_BIN_DIR: optionalText,
  APP_BASE_URL: httpUrl,
  COLLAB_HOST: z.string().min(1, { error: "must not be empty" }).default("127.0.0.1"),
  COLLAB_PORT: z.coerce
    .number({ error: "must be a port number" })
    .int({ error: "must be a port number" })
    .min(1, { error: "must be a port number" })
    .max(65535, { error: "must be a port number" })
    .default(3101),
  COLLAB_INTERNAL_URL: httpUrl.default("http://127.0.0.1:3101"),
  // Where browsers reach the collaboration process.
  COLLAB_PUBLIC_URL: wsUrl.default("ws://127.0.0.1:3101"),
  // Session, two-step and live editing keys are derived from this.
  APP_SECRET: z
    .string({ error: "must be set" })
    .regex(/^[A-Za-z0-9+/_-]+={0,2}$/, { error: "must be base64" })
    .refine((value) => Buffer.from(value, "base64").length >= 32, {
      error: "must hold at least 32 bytes",
    }),
  // Email is off when SMTP_HOST is empty.
  SMTP_HOST: optionalText,
  SMTP_PORT: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(1).max(65535).default(587)),
  // True for TLS from the start (usually port 465). Otherwise STARTTLS is required.
  SMTP_SECURE: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["true", "false"]).default("false")),
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  SMTP_FROM: optionalText,
  FILE_STORAGE: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["disk", "s3"], { error: "must be disk or s3" }).default("disk")),
  FILE_DIRECTORY: optionalText,
  S3_BUCKET: optionalText,
  S3_REGION: optionalText,
  S3_ENDPOINT: z.preprocess((value) => (value === "" ? undefined : value), httpUrl.optional()),
  // Without keys, the machine's role is used.
  S3_ACCESS_KEY_ID: optionalText,
  S3_SECRET_ACCESS_KEY: optionalText,
  // Uploads aren't scanned for viruses when CLAMAV_HOST is empty.
  CLAMAV_HOST: optionalText,
  CLAMAV_PORT: z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(1).max(65535).default(3310)),
  // Only tests read this: a local S3 gateway.
  TEST_S3_ENDPOINT: z.preprocess((value) => (value === "" ? undefined : value), httpUrl.default("http://127.0.0.1:7071")),
}).superRefine((value, context) => {
  const needed = (path: string, message: string) =>
    context.addIssue({ code: "custom", path: [path], message });
  if (value.FILE_STORAGE === "disk") {
    if (!value.FILE_DIRECTORY) needed("FILE_DIRECTORY", "must be set when FILE_STORAGE is disk");
    else if (isServedFolder(value.FILE_DIRECTORY)) {
      needed("FILE_DIRECTORY", "must not be in a folder that is served or rebuilt");
    }
  } else {
    if (!value.S3_BUCKET) needed("S3_BUCKET", "must be set when FILE_STORAGE is s3");
    if (!value.S3_REGION) needed("S3_REGION", "must be set when FILE_STORAGE is s3");
  }
  if (Boolean(value.S3_ACCESS_KEY_ID) !== Boolean(value.S3_SECRET_ACCESS_KEY)) {
    needed("S3_SECRET_ACCESS_KEY", "must be set exactly when S3_ACCESS_KEY_ID is");
  }
  if (value.APP_BASE_URL.startsWith("https:") && !value.COLLAB_PUBLIC_URL.startsWith("wss:")) {
    context.addIssue({
      code: "custom",
      path: ["COLLAB_PUBLIC_URL"],
      message: "must be wss:// when APP_BASE_URL is https://",
    });
  }
  if (value.RATE_LIMITS === "off" && !isLoopbackUrl(value.APP_BASE_URL)) {
    needed("RATE_LIMITS", "may be off only when APP_BASE_URL is on loopback");
  }
  if (value.SMTP_HOST && !value.SMTP_FROM) {
    context.addIssue({ code: "custom", path: ["SMTP_FROM"], message: "must be set with SMTP_HOST" });
  }
  if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD)) {
    context.addIssue({
      code: "custom",
      path: ["SMTP_PASSWORD"],
      message: "must be set exactly when SMTP_USER is",
    });
  }
});

export type Env = z.infer<typeof envSchema>;

/** Holds the names of the invalid variables, which are safe to log, never their values. */
export class ConfigurationError extends Error {
  constructor(
    message: string,
    readonly variables: string[],
  ) {
    super(message);
    this.name = "ConfigurationError";
  }
}

/** Validates configuration. Error messages name variables, never their values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join(".")}: ${issue.message}`,
    );
    throw new ConfigurationError(
      `Invalid environment configuration:\n${problems.join("\n")}`,
      result.error.issues.map((issue) => issue.path.join(".")),
    );
  }

  return result.data;
}

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
