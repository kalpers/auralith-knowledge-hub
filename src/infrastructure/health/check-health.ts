import { sql } from "drizzle-orm";

import { getDatabase, type Database } from "@/db";

export async function isDatabaseHealthy(
  connect: () => Database = getDatabase,
): Promise<boolean> {
  try {
    await connect().execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

export async function isCollaborationHealthy(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(new URL("/health", baseUrl), {
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    const body: unknown = await response.json();
    return response.ok && (body as { status?: unknown } | null)?.status === "ok";
  } catch {
    return false;
  }
}
