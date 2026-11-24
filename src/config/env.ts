import { z } from "zod";

const postgresUrl = z.url({
  protocol: /^postgres(ql)?$/,
  error: "must be a postgres:// or postgresql:// URL",
});
const httpUrl = z.url({
  protocol: /^https?$/,
  error: "must be an http:// or https:// URL",
});

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"], {
      error: "must be one of development, test, production",
    })
    .default("development"),
  DATABASE_URL: postgresUrl,
  // Only test tooling reads this.
  TEST_DATABASE_URL: postgresUrl.optional(),
  APP_BASE_URL: httpUrl,
  COLLAB_HOST: z.string().min(1, { error: "must not be empty" }).default("127.0.0.1"),
  COLLAB_PORT: z.coerce
    .number({ error: "must be a port number" })
    .int({ error: "must be a port number" })
    .min(1, { error: "must be a port number" })
    .max(65535, { error: "must be a port number" })
    .default(3101),
  COLLAB_INTERNAL_URL: httpUrl.default("http://127.0.0.1:3101"),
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
