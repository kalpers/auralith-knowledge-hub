import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { getEnv } from "../config/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

type Connection = { client: postgres.Sql; database: Database };

// Stored on globalThis so dev-server hot reloads reuse one connection pool.
const store = globalThis as typeof globalThis & { docspaceConnection?: Connection };

/** The application database. Connections open on the first query. */
export function getDatabase(): Database {
  if (!store.docspaceConnection) {
    const client = postgres(getEnv().DATABASE_URL, { max: 10, connect_timeout: 10 });
    store.docspaceConnection = { client, database: drizzle(client, { schema }) };
  }

  return store.docspaceConnection.database;
}

/** Closes the pool so short-lived processes can exit. */
export async function closeDatabase(): Promise<void> {
  const connection = store.docspaceConnection;
  store.docspaceConnection = undefined;
  await connection?.client.end();
}
