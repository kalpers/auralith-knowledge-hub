import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { getEnv } from "../config/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

type Connection = { client: postgres.Sql; database: Database };

// Stored on globalThis so dev-server hot reloads reuse one connection pool.
const store = globalThis as typeof globalThis & { scribehallConnection?: Connection };

/** The application database. Connections open on the first query. */
export function getDatabase(): Database {
  if (!store.scribehallConnection) {
    const client = postgres(getEnv().DATABASE_URL, { max: 10, connect_timeout: 10 });
    store.scribehallConnection = { client, database: drizzle(client, { schema }) };
  }

  return store.scribehallConnection.database;
}

/** One connection of its own that is never recycled, for listening and locks. */
export function createDedicatedClient(onclose?: () => void): postgres.Sql {
  return postgres(getEnv().DATABASE_URL, {
    max: 1,
    connect_timeout: 10,
    idle_timeout: 0,
    max_lifetime: null,
    onclose,
    onnotice: () => {},
  });
}

/** Closes the pool so short-lived processes can exit. */
export async function closeDatabase(): Promise<void> {
  const connection = store.scribehallConnection;
  store.scribehallConnection = undefined;
  await connection?.client.end();
}
