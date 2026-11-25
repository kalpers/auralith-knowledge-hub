import { setTimeout as delay } from "node:timers/promises";

import type postgres from "postgres";

import { createDedicatedClient } from "@/db";
import { logger } from "@/infrastructure/logging/logger";

/** Any fixed number. PostgreSQL keeps these locks per database. */
const LOCK_ID = 721_455_901;
const WAIT_MS = 15_000;
const CHECK_MS = 5_000;

export type InstanceLock = { release(): Promise<void> };

async function acquire(client: postgres.Sql, waitMs: number): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const [row] = await client`select pg_try_advisory_lock(${LOCK_ID}) as locked`;
      if (row.locked) return true;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    if (Date.now() >= deadline) return false;
    await delay(250);
  }
}

/**
 * Lets one collaboration process run at a time. If the connection holding the lock is lost, the lock
 * is taken again. If that fails, onLost is called.
 */
export async function takeInstanceLock(
  onLost: () => void,
  waitMs = WAIT_MS,
): Promise<InstanceLock> {
  let released = false;
  const client = createDedicatedClient();
  const taken = await acquire(client, waitMs).catch(async (error: unknown) => {
    await client.end({ timeout: 1 });
    throw error;
  });
  if (!taken) {
    await client.end({ timeout: 1 });
    throw new Error("Another collaboration process is running");
  }

  async function check(): Promise<void> {
    // A new connection doesn't hold the lock the old one had.
    const held = await client`
      select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted
    `.then(
      (rows) => rows.length > 0,
      () => false,
    );
    if (held || released) return;
    logger.error("Collaboration process lost its lock");
    const again = await acquire(client, waitMs).catch(() => false);
    if (!again && !released) onLost();
  }

  let checking = false;
  const timer = setInterval(() => {
    if (checking) return;
    checking = true;
    void check().finally(() => {
      checking = false;
    });
  }, CHECK_MS);

  return {
    async release() {
      released = true;
      clearInterval(timer);
      await client.end({ timeout: 1 });
    },
  };
}
