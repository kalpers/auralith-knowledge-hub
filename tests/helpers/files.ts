import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";

import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq, sql } from "drizzle-orm";

import { testS3Settings } from "../../src/config/tooling-env";
import { getDatabase } from "../../src/db";
import { outboxEvents } from "../../src/db/schema";
import { DiskStorage } from "../../src/infrastructure/files/disk-storage";
import type { FileStorageService } from "../../src/infrastructure/files/file-storage";
import { S3Storage } from "../../src/infrastructure/files/s3-storage";
import type { Scanner } from "../../src/infrastructure/scanning/clamav";
import { uploadFile, type UploadInput } from "../../src/modules/files/uploads";
import type { Actor } from "../../src/modules/permissions/authorize";

export function makeDirectory(): string {
  return mkdtempSync(path.join(tmpdir(), "scribehall-files-"));
}

export const testDisk = () => new DiskStorage(makeDirectory());

/** Fails when the S3 gateway in docker-compose.yml isn't running. */
export async function testS3(): Promise<S3Storage> {
  const { bucket, ...settings } = testS3Settings();
  const client = new S3Client({ ...settings, forcePathStyle: true });
  await client.send(new CreateBucketCommand({ Bucket: bucket })).catch((error: Error) => {
    if (!/BucketAlready/.test(error.name)) throw error;
  });
  return new S3Storage({ bucket, ...settings });
}

export async function* parts(...values: (Uint8Array | string)[]): AsyncGenerator<Uint8Array> {
  for (const value of values) yield typeof value === "string" ? Buffer.from(value) : value;
}

export async function readAll(stream: Readable): Promise<Buffer> {
  const found: Buffer[] = [];
  for await (const chunk of stream) found.push(chunk as Buffer);
  return Buffer.concat(found);
}

export async function upload(
  storage: FileStorageService,
  actor: Actor | null,
  pageId: string,
  value: Uint8Array | string,
  options: Partial<Omit<UploadInput, "pageId" | "body">> & { scanner?: Scanner; body?: AsyncIterable<Uint8Array> } = {},
) {
  const { scanner, body, ...rest } = options;
  return uploadFile(getDatabase(), { storage, scanner }, actor, {
    pageId,
    name: "file.txt",
    unnamed: false,
    place: "list",
    body: body ?? parts(value),
    ...rest,
  });
}

/** Brings released bytes' removal forward from a day away to now (Phase 17 C3). */
export async function makeReleasesDue(): Promise<number> {
  const due = await getDatabase()
    .update(outboxEvents)
    .set({ availableAt: sql`clock_timestamp()` })
    .where(and(eq(outboxEvents.event, "files.object-released"), eq(outboxEvents.status, "pending")))
    .returning({ id: outboxEvents.id });
  return due.length;
}
