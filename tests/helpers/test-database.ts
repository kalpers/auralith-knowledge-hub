import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { assertSafeTestDatabaseUrl } from "../../src/config/test-database-url";

export async function migrateTestDatabase(testUrl: string): Promise<void> {
  assertSafeTestDatabaseUrl(testUrl);
  const client = postgres(testUrl, { max: 1, connect_timeout: 10, onnotice: () => {} });

  try {
    await migrate(drizzle(client), { migrationsFolder: "drizzle/migrations" });
  } finally {
    await client.end();
  }
}

/** Drops and recreates the test database and applies migrations, after checking it is one. */
export async function recreateTestDatabase(testUrl: string): Promise<void> {
  assertSafeTestDatabaseUrl(testUrl);
  const adminUrl = new URL(testUrl);
  const name = adminUrl.pathname.slice(1);
  adminUrl.pathname = "/postgres";
  const client = postgres(adminUrl.toString(), { max: 1, connect_timeout: 10, onnotice: () => {} });

  try {
    await client`drop database if exists ${client(name)} with (force)`;
    await client`create database ${client(name)}`;
  } finally {
    await client.end();
  }

  await migrateTestDatabase(testUrl);
}
