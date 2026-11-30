import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getEnv } from "@/config/env";
import { postgresTool, requireTestDatabaseUrl, requireTestMigrationDatabaseUrl } from "@/config/tooling-env";
import type { Database } from "@/db";
import * as schema from "@/db/schema";
import {
  BackupError,
  FILES,
  restoreBackup,
  takeBackup,
  verifyBackup,
  type BackupSettings,
  type Manifest,
} from "@/infrastructure/backup/backup";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { openFile } from "@/modules/files/files";
import { getPage } from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser } from "../../helpers/accounts";
import { readAll, testDisk, testS3, upload } from "../../helpers/files";
import { makePage } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";
import { createEmptyTestDatabase, siblingTestDatabase } from "../../helpers/test-database";

// 14.4, Phase 17 D26: back up the shared test database, restore it beside it, and compare.

const tools = { pgDump: postgresTool("pg_dump"), pgRestore: postgresTool("pg_restore") };
const restored = siblingTestDatabase("restore");
const folder = () => mkdtempSync(path.join(tmpdir(), "scribehall-backup-"));

let source: FileStorageService;
let editor: Actor;
let spaceId: string;
let slug: string;
let fileIds: string[];
let backupFolder: string;
let manifest: Manifest;
const clients: postgres.Sql[] = [];

const settingsFor = (storage: FileStorageService, target = restored): BackupSettings => ({
  ownerUrl: target.ownerUrl,
  runtimeUrl: target.runtimeUrl,
  storage,
  tools,
});

function open(url: string): Database {
  const client = postgres(url, { max: 2, onnotice: () => {} });
  clients.push(client);
  return drizzle(client, { schema });
}

beforeAll(async () => {
  source = testDisk();
  const editorUser = await createUser();
  editor = await actorFor(editorUser);
  spaceId = (await createSpaceRow((await createSbuRow()).id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit");
  const page = await makePage(editor, spaceId, { title: "Backed up" });
  slug = page.slug;
  const first = await upload(source, editor, page.id, "first file", { name: "one.txt" });
  const second = await upload(source, editor, page.id, "second file", { name: "two.txt" });
  fileIds = [first.fileId, second.fileId];

  backupFolder = folder();
  manifest = await takeBackup(
    { ownerUrl: requireTestMigrationDatabaseUrl(), runtimeUrl: requireTestDatabaseUrl(), storage: source, tools },
    backupFolder,
  );
}, 120_000);

afterAll(async () => {
  for (const client of clients) await client.end();
});

describe("a backup", () => {
  it("holds the dump, every file this test stored, checksums and row counts", async () => {
    expect(existsSync(path.join(backupFolder, "database.dump"))).toBe(true);
    expect(manifest.files.length).toBeGreaterThanOrEqual(2);
    expect(manifest.rows.pages).toBeGreaterThan(0);
    expect(manifest.rows.audit_events).toBeGreaterThan(0);
    // Other test files stored their bytes elsewhere; their keys are listed as missing, not lost.
    expect(manifest.files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256))).toBe(true);
    expect(await verifyBackup({ tools }, backupFolder)).toMatchObject({
      problems: manifest.missing.map((key) => expect.stringContaining(key)),
    });
  });

  it("never holds APP_SECRET", () => {
    const secret = getEnv().APP_SECRET;
    expect(readFileSync(path.join(backupFolder, "manifest.json"), "utf8")).not.toContain(secret);
    expect(readFileSync(path.join(backupFolder, "database.dump")).includes(Buffer.from(secret))).toBe(false);
  });

  it("refuses a folder that isn't empty", async () => {
    await expect(
      takeBackup({ ...settingsFor(source), ownerUrl: requireTestMigrationDatabaseUrl() }, backupFolder),
    ).rejects.toThrow(BackupError);
  });
});

describe("restoring", () => {
  let target: FileStorageService;

  beforeAll(async () => {
    await createEmptyTestDatabase(restored.ownerUrl);
    target = await testS3();
    await restoreBackup(settingsFor(target), backupFolder);
  }, 120_000);

  it("brings back every row, and the runtime role can use it", async () => {
    const database = open(restored.runtimeUrl);
    const opened = await getPage(database, editor, { spaceId, slug });
    expect("page" in opened && opened.page.title).toBe("Backed up");
  });

  it("brings back every file's bytes, here from disk to S3", async () => {
    const database = open(restored.runtimeUrl);
    for (const [fileId, text] of [
      [fileIds[0], "first file"],
      [fileIds[1], "second file"],
    ]) {
      const file = await openFile(database, editor, { fileId, number: 1 });
      expect((await readAll(await target.read(file.key))).toString()).toBe(text);
    }
  });

  it("refuses a database that already has tables", async () => {
    await expect(restoreBackup(settingsFor(testDisk()), backupFolder)).rejects.toThrow(/already has tables/);
  });

  it("refuses a file store that already holds the backup's files", async () => {
    const other = siblingTestDatabase("restore_twice");
    await createEmptyTestDatabase(other.ownerUrl);
    await expect(restoreBackup(settingsFor(target, other), backupFolder)).rejects.toThrow(/file store already holds/);
  });
});

describe("a damaged backup", () => {
  it("fails its checks, and can't be restored", async () => {
    const copy = folder();
    const original = backupFolder;
    // A copy, so the other tests keep a good backup.
    for (const name of ["manifest.json", "database.dump"]) {
      writeFileSync(path.join(copy, name), readFileSync(path.join(original, name)));
    }
    mkdirSync(path.join(copy, FILES));
    for (const file of manifest.files) {
      writeFileSync(path.join(copy, FILES, file.key), readFileSync(path.join(original, FILES, file.key)));
    }
    const damaged = manifest.files[0].key;
    writeFileSync(path.join(copy, FILES, damaged), "something else");

    const { problems } = await verifyBackup({ tools }, copy);
    expect(problems).toContain(`File ${damaged} has changed or is damaged.`);

    const other = siblingTestDatabase("restore_damaged");
    await createEmptyTestDatabase(other.ownerUrl);
    await expect(restoreBackup(settingsFor(testDisk(), other), copy)).rejects.toThrow(/failed its checks/);
  });

  it("is not a backup without its manifest", async () => {
    await expect(verifyBackup({ tools }, folder())).rejects.toThrow(/not a Auralith Knowledge Hub backup/);
  });
});
