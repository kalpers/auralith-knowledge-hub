import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";

import { eq } from "drizzle-orm";

import { getEnv } from "../../src/config/env";
import { loadLocalEnv, postgresTool, switchToLoadDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { organizationRoleAssignments, organizations, sbuMemberships, sbus, spaces, users } from "../../src/db/schema";
import { takeBackup } from "../../src/infrastructure/backup/backup";
import { getFileStorage } from "../../src/infrastructure/files/file-storage";
import { dispatchOutbox } from "../../src/infrastructure/outbox/dispatch-outbox";
import { accountEventDefinitions } from "../../src/modules/auth/account-events";
import { hashPassword } from "../../src/modules/auth/password-hash";
import { addPageComment, replyToThread } from "../../src/modules/comments/comments";
import { createFileHandlers, fileEventDefinitions } from "../../src/modules/files/file-events";
import { uploadFile } from "../../src/modules/files/uploads";
import { createAnnouncementHandlers } from "../../src/modules/notifications/announce";
import { notificationEventDefinitions } from "../../src/modules/notifications/notification-events";
import { setPageWatch, setSpaceWatch } from "../../src/modules/notifications/watching";
import { ensureOrganization } from "../../src/modules/organization/ensure-organization";
import { createPage } from "../../src/modules/pages/pages";
import { setRestriction } from "../../src/modules/pages/restrictions";
import type { Actor } from "../../src/modules/permissions/authorize";
import { addLabels } from "../../src/modules/search/labels";
import { setFavorite } from "../../src/modules/search/personal-lists";
import { createSpace, setSpaceAccess } from "../../src/modules/spaces/spaces";
import { requestSpaceCopy } from "../../src/workflows/copy-space";
import { actorFor } from "../helpers/accounts";
import { contentOf, key, pageRow, publish, write } from "../helpers/pages";
import { PNG } from "../helpers/sample-files";
import { createGroupRow } from "../helpers/spaces";
import { prepareTestDatabase, siblingTestDatabase } from "../helpers/test-database";
import type { LoadData, LoadPage } from "./load-data";
import { loadPaths } from "./load-data";
import {
  COMMON_WORD,
  FULL_SIZE,
  LARGE_SPACES,
  LARGE_SPACES_BY_SBU,
  SBU_COUNT,
  SEALED_MARKER,
  SIDE_PAGES,
  VOCABULARY,
  emailOf,
  nameOf,
  pick,
  roles,
  sbuAdmin,
  sbusOf,
  seeded,
  sentence,
  sizes,
  spread,
  treeSlots,
  type DataSize,
} from "./load-plan";

/**
 * Builds the load test's data through the domain services, then backs it up (Phase 18 D5):
 *
 *   npm run load:data                     the full set, about 10,000 pages
 *   npm run load:data -- --pages 50 --people 20 --suffix gen --no-backup
 *
 * Into `scribehall_load_test` (or `scribehall_load_<suffix>_test`) beside the test database, with
 * files in `.local/load/<name>/files`. Never anywhere else.
 */

const random = seeded(2026);
const SBU_NAMES = ["Engineering", "Operations", "Sales", "Finance", "Research"];

/** Runs `work` on every item, at most `limit` at a time. */
async function inParallel<T>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        await work(items[index], index);
      }
    }),
  );
}

const paragraphs = (count: number, extra = "") => ({
  type: "doc",
  content: Array.from({ length: count }, (_, index) => ({
    type: "paragraph",
    content: [{ type: "text", text: `${sentence(random, 40)} ${index === 0 ? `${COMMON_WORD} ${extra}`.trim() : ""}`.trim() }],
  })),
});

const commentBody = () => contentOf(sentence(random, 12));

function progress(label: string, started: number) {
  process.stdout.write(`${label} (${Math.round((performance.now() - started) / 1000)} s)\n`);
}

async function spaceVersion(spaceId: string): Promise<number> {
  const [space] = await getDatabase().select({ version: spaces.version }).from(spaces).where(eq(spaces.id, spaceId));
  return space.version;
}

type SpacePlan = { id: string; sbu: number; count: number; kind: LoadData["spaces"][number]["kind"] };

async function main() {
  const { values } = parseArgs({
    options: {
      pages: { type: "string" },
      people: { type: "string" },
      suffix: { type: "string" },
      "no-backup": { type: "boolean" },
    },
  });
  const size: DataSize = {
    pages: values.pages ? Number(values.pages) : FULL_SIZE.pages,
    people: values.people ? Number(values.people) : FULL_SIZE.people,
  };
  if (!(size.pages >= 40 && size.people >= 20)) throw new Error("Use at least 40 pages and 20 people");
  loadLocalEnv();
  const name = values.suffix ? `load_${values.suffix}` : "load";
  if (values.suffix && !/^[a-z0-9]+$/.test(values.suffix)) throw new Error("The suffix is letters and digits");
  const urls = siblingTestDatabase(name);
  const paths = loadPaths(name);
  rmSync(paths.root, { recursive: true, force: true });
  mkdirSync(paths.files, { recursive: true });
  switchToLoadDatabase({ ...urls, fileDirectory: paths.files });
  const started = performance.now();
  await prepareTestDatabase(urls);
  const database = getDatabase();
  await ensureOrganization(database);
  const storage = getFileStorage();

  // People: `size.people` who take part in runs, and the keeper, who owns the sealed pages.
  const password = randomBytes(18).toString("base64url");
  const passwordHash = await hashPassword(password);
  const [{ id: organizationId }] = await database.select({ id: organizations.id }).from(organizations);
  const keeperIndex = size.people;
  const people = await database
    .insert(users)
    .values(
      Array.from({ length: size.people + 1 }, (_, person) => ({
        organizationId,
        email: emailOf(person),
        name: person === keeperIndex ? "Sealed Keeper" : nameOf(person),
        status: "active" as const,
        passwordHash,
      })),
    )
    .returning({ id: users.id, organizationId: users.organizationId, email: users.email });
  await database.insert(organizationRoleAssignments).values({ organizationId, userId: people[keeperIndex].id, role: "admin" });
  const actors: Actor[] = [];
  for (const person of people) actors.push(await actorFor(person));
  progress(`${people.length} people`, started);

  // SBUs and groups. The keeper belongs to every SBU, so their pages can be anywhere.
  const sbuRows = await database
    .insert(sbus)
    .values(SBU_NAMES.slice(0, SBU_COUNT).map((sbuName) => ({ organizationId, name: sbuName })))
    .returning({ id: sbus.id });
  const membersOf: number[][] = sbuRows.map(() => []);
  for (let person = 0; person < size.people; person += 1) {
    for (const sbu of sbusOf(person)) membersOf[sbu].push(person);
  }
  await database.insert(sbuMemberships).values(
    sbuRows.flatMap((sbu, index) => [
      ...membersOf[index].map((person) => ({
        organizationId,
        sbuId: sbu.id,
        userId: people[person].id,
        role: person === sbuAdmin(index) ? ("admin" as const) : ("member" as const),
      })),
      { organizationId, sbuId: sbu.id, userId: people[keeperIndex].id, role: "member" as const },
    ]),
  );
  const shape = sizes(size);
  const groupsOf: { id: string; members: number[] }[][] = [];
  for (let sbu = 0; sbu < SBU_COUNT; sbu += 1) {
    groupsOf.push([]);
    for (let index = 0; index < shape.groupsPerSbu; index += 1) {
      const members = Array.from({ length: 5 }, () => pick(random, membersOf[sbu]));
      const unique = [...new Set(members)];
      const group = await createGroupRow(sbuRows[sbu].id, unique.map((person) => people[person]));
      groupsOf[sbu].push({ id: group.id, members: unique });
    }
  }
  progress("SBUs and groups", started);

  // Spaces: 16 large, one of 2,000 pages to copy, four small ones shared with SBU 0, and the live space.
  const spacePlans: SpacePlan[] = [];
  const makeSpace = async (sbu: number, spaceName: string) =>
    createSpace(database, actors[sbuAdmin(sbu)], { sbuId: sbuRows[sbu].id, name: spaceName, description: sentence(random, 10) });
  let large = 0;
  for (let sbu = 0; sbu < SBU_COUNT; sbu += 1) {
    for (let index = 0; index < LARGE_SPACES_BY_SBU[sbu]; index += 1) {
      const id = await makeSpace(sbu, `${SBU_NAMES[sbu]} handbook ${index + 1}`);
      spacePlans.push({ id, sbu, count: shape.largeSpacePages[large], kind: "large" });
      large += 1;
    }
  }
  spacePlans.push({ id: await makeSpace(4, "Research archive"), sbu: 4, count: shape.copySourcePages, kind: "copy-source" });
  for (let sbu = 1; sbu < SBU_COUNT; sbu += 1) {
    const id = await makeSpace(sbu, `${SBU_NAMES[sbu]} notes for Engineering`);
    await setSpaceAccess(database, actors[sbuAdmin(sbu)], {
      spaceId: id,
      principal: { type: "sbu", id: sbuRows[0].id },
      permissions: ["space.view", "space.comment"],
      expectedVersion: await spaceVersion(id),
    });
    spacePlans.push({ id, sbu, count: shape.sharedSpacePages, kind: "shared" });
  }
  progress(`${spacePlans.length} spaces`, started);

  // Pages, through the commands: each published 1 to 5 times, about 3 on average.
  const loadPages: LoadPage[] = [];
  const restrictedGroup = new Map<string, { groupId: string; ownerIndex: number }>();
  // From the other end, so small sets still have sealed pages under open parents.
  const sealedTotal = spread(shape.sealed, LARGE_SPACES).reverse();
  const groupTotal = spread(shape.groupRestricted, LARGE_SPACES);
  let largeIndex = 0;
  let versions = 0;
  await inParallel(
    spacePlans.map((plan) => ({ plan, order: plan.kind === "large" ? largeIndex++ : -1 })),
    8,
    async ({ plan, order }) => {
      const slots = treeSlots(plan.count);
      const ids: string[] = [];
      const levelTwo = slots.filter((slot) => slot.depth === 1).map((slot) => slot.index);
      // Pages with nothing below them: the third level in a full-size space, the second in a tiny one.
      const parents = new Set(slots.map((slot) => slot.parent));
      const leaves = slots.filter((slot) => slot.parent !== null && !parents.has(slot.index)).map((slot) => slot.index);
      const groupPages = new Set(order >= 0 ? levelTwo.slice(0, groupTotal[order]) : []);
      // Sealed pages sit under open parents, which the keeper can view, and are never group pages.
      const openLeaves = leaves.filter((index) => !groupPages.has(index) && !groupPages.has(slots[index].parent!));
      // slice(-0) would take every leaf.
      const sealedPages = new Set(order >= 0 && sealedTotal[order] > 0 ? openLeaves.slice(-sealedTotal[order]) : []);
      const allowedUnder = new Map<number, number[]>();
      const titles = new Set<string>();
      for (const slot of slots) {
        const sealed = sealedPages.has(slot.index);
        // Below a restricted page, only those it allows can add pages.
        const candidates = (slot.parent !== null && allowedUnder.get(slot.parent)) || membersOf[plan.sbu];
        const ownerIndex = sealed ? keeperIndex : pick(random, candidates);
        const actor = actors[ownerIndex];
        let title = `${sentence(random, 3).slice(0, -1)} ${slot.index + 1}`;
        while (titles.has(title)) title = `${title} again`;
        titles.add(title);
        if (sealed) title = `${title} ${SEALED_MARKER}`;
        const parentId = slot.parent === null ? null : ids[slot.parent];
        const { id } = await createPage(database, actor, { spaceId: plan.id, parentId, title });
        ids.push(id);
        // Restricted before publishing, so nothing hidden is ever visible.
        let hidden: LoadPage["hidden"] = null;
        const inherited = parentId ? restrictedGroup.get(parentId) : undefined;
        if (sealed) {
          await setRestriction(database, actor, {
            pageId: id,
            kind: "view",
            members: { userIds: [people[keeperIndex].id], groupIds: [] },
            expectedVersion: (await pageRow(id)).version,
          });
          hidden = "sealed";
        } else if (groupPages.has(slot.index)) {
          const group = pick(random, groupsOf[plan.sbu]);
          await setRestriction(database, actor, {
            pageId: id,
            kind: "view",
            members: { userIds: [people[ownerIndex].id], groupIds: [group.id] },
            expectedVersion: (await pageRow(id)).version,
          });
          restrictedGroup.set(id, { groupId: group.id, ownerIndex });
          hidden = { groupId: group.id, members: [...new Set([...group.members, ownerIndex])] };
        } else if (inherited) {
          const group = groupsOf[plan.sbu].find((found) => found.id === inherited.groupId)!;
          hidden = { groupId: group.id, members: [...new Set([...group.members, inherited.ownerIndex])] };
        }
        if (hidden !== null && hidden !== "sealed") allowedUnder.set(slot.index, hidden.members);
        const times = 1 + Math.floor(random() * 5);
        for (let version = 0; version < times; version += 1) {
          await write(actor, id, paragraphs(3, sealed ? SEALED_MARKER : "") as never);
          await publish(actor, id);
          versions += 1;
        }
        const row = await pageRow(id);
        loadPages.push({ id, spaceId: plan.id, slug: row.slug, ownerIndex, hidden, depth: slot.depth });
      }
      progress(`  ${plan.count} pages in a ${plan.kind} space`, started);
    },
  );
  progress(`${loadPages.length} pages, ${versions} versions`, started);

  // Who may view a page, as the driver works it out: the space's SBU members, or SBU 0 for shared spaces.
  const sbuOfSpace = new Map(spacePlans.map((plan) => [plan.id, plan.sbu]));
  const sharedSpaces = new Set(spacePlans.filter((plan) => plan.kind === "shared").map((plan) => plan.id));
  const mayView = (person: number, page: LoadPage) => {
    const sbu = sbuOfSpace.get(page.spaceId)!;
    const inSpace = sbusOf(person).includes(sbu) || (sharedSpaces.has(page.spaceId) && sbusOf(person).includes(0));
    if (!inSpace || page.hidden === "sealed") return false;
    return page.hidden === null || page.hidden.members.includes(person);
  };
  const viewersOf = (page: LoadPage) => Array.from({ length: size.people }, (_, person) => person).filter((person) => mayView(person, page));
  const openPages = loadPages.filter((page) => page.hidden === null);

  // Comments, a third of them replies.
  let threads: string[] = [];
  await inParallel(Array.from({ length: shape.comments }, (_, index) => index), 8, async (index) => {
    if (index % 3 === 2 && threads.length > 0) {
      const thread = pick(random, threads);
      const page = threadPages.get(thread)!;
      await replyToThread(database, actors[pick(random, viewersOf(page))], { threadId: thread, body: commentBody(), key: key() });
      return;
    }
    const page = pick(random, openPages);
    const { threadId } = await addPageComment(database, actors[pick(random, viewersOf(page))], { pageId: page.id, body: commentBody(), key: key() });
    threadPages.set(threadId, page);
    threads.push(threadId);
    if (index % 10_000 === 0 && index > 0) progress(`  ${index} comments`, started);
  });
  threads = [];
  progress(`${shape.comments} comments`, started);

  // Files: text notes and small pictures, about one page in two, each by someone who can edit it.
  const files: LoadData["files"] = [];
  await inParallel(Array.from({ length: shape.files }, (_, index) => index), 4, async (index) => {
    const page = pick(random, openPages);
    const picture = index % 4 === 0;
    const bytes = picture ? PNG : Buffer.from(`${sentence(random, 200)}\n`.repeat(1 + (index % 20)));
    const shown = await uploadFile(database, { storage, scanner: undefined }, actors[page.ownerIndex], {
      pageId: page.id,
      name: `${picture ? "picture" : "notes"}-${index + 1}.${picture ? "png" : "txt"}`,
      unnamed: false,
      place: "list",
      body: (async function* () {
        yield bytes;
      })(),
    });
    files.push({ id: shown.fileId, pageId: page.id });
  });
  progress(`${files.length} files`, started);

  // Labels on a third of the pages; watches and favorites for each person.
  const labelNames = VOCABULARY.slice(0, 50);
  await inParallel(openPages.filter((_, index) => index % 3 === 0), 8, async (page) => {
    const names = [...new Set([pick(random, labelNames), pick(random, labelNames)])];
    await addLabels(database, actors[page.ownerIndex], { pageId: page.id, names });
  });
  await inParallel(Array.from({ length: size.people }, (_, person) => person), 8, async (person) => {
    const visible = openPages.filter((page) => mayView(person, page));
    for (let index = 0; index < 5 && visible.length > 0; index += 1) {
      const page = pick(random, visible);
      await setPageWatch(database, actors[person], { pageId: page.id, watching: true });
      await setFavorite(database, actors[person], { pageId: page.id, on: true }).catch(() => undefined);
    }
    const home = spacePlans.find((plan) => plan.kind === "large" && sbusOf(person).includes(plan.sbu));
    if (home) await setSpaceWatch(database, actors[person], { spaceId: home.id, watching: true });
  });
  progress("Labels, watches and favorites", started);

  // The live space (D3): one main page, side pages and the two pages for the step beyond (D9).
  // Every live editor gets their own grant, so taking it away removes their access (D3).
  const steadyRoles = roles(Math.min(100, size.people / 2), size.people - Math.min(100, size.people / 2));
  const liveSpaceId = await makeSpace(0, "Live editing");
  const liveEditors = [...steadyRoles.browsers, ...steadyRoles.mainEditors, ...steadyRoles.sideEditors, ...steadyRoles.stressEditors];
  for (const person of liveEditors) {
    await setSpaceAccess(database, actors[sbuAdmin(0)], {
      spaceId: liveSpaceId,
      principal: { type: "user", id: people[person].id },
      permissions: ["space.view", "space.comment", "space.edit"],
      expectedVersion: await spaceVersion(liveSpaceId),
    });
  }
  const livePage = async (title: string) => {
    const { id } = await createPage(database, actors[sbuAdmin(0)], { spaceId: liveSpaceId, parentId: null, title });
    await write(actors[sbuAdmin(0)], id, paragraphs(2) as never);
    await publish(actors[sbuAdmin(0)], id);
    const row = await pageRow(id);
    return { id, slug: row.slug };
  };
  const live = {
    spaceId: liveSpaceId,
    main: await livePage("Live planning notes"),
    side: [] as { id: string; slug: string }[],
    stress: [await livePage("Busy page A"), await livePage("Busy page B")],
  };
  for (let index = 0; index < SIDE_PAGES; index += 1) live.side.push(await livePage(`Shared notes ${index + 1}`));
  progress("Live editing space", started);

  // A copy of the 2,000-page space into SBU 1, waiting for SBU 1's admin to accept it (D13).
  const copySource = spacePlans.find((plan) => plan.kind === "copy-source")!;
  const copy = await requestSpaceCopy(database, actors[sbuAdmin(4)], {
    spaceId: copySource.id,
    toSbuId: sbuRows[1].id,
    name: "Research archive copy",
    key: randomUUID(),
  });

  // Notices from all of the above are delivered, so a run starts with an empty outbox.
  const definitions = { ...accountEventDefinitions, ...fileEventDefinitions, ...notificationEventDefinitions };
  const handlers = { ...createFileHandlers(storage), ...createAnnouncementHandlers(database, false) };
  // Claims skip locked rows, so eight loops deliver side by side.
  let delivered = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (;;) {
        const count = await dispatchOutbox(database, definitions, handlers, { limit: 200, events: Object.keys(handlers) });
        delivered += count;
        if (count === 0) return;
      }
    }),
  );
  progress(`${delivered} queued notices delivered`, started);

  const data: LoadData = {
    builtAt: new Date().toISOString(),
    size,
    password,
    keeperIndex,
    people: people.map((person, index) => ({ id: person.id, email: person.email!, index })),
    sbus: sbuRows.map((sbu, index) => ({ id: sbu.id, members: membersOf[index] })),
    spaces: spacePlans.map((plan) => ({ id: plan.id, sbu: plan.sbu, kind: plan.kind, pages: plan.count })),
    pages: loadPages,
    files,
    live,
    copyRequestId: copy.requestId,
    words: VOCABULARY,
  };
  writeFileSync(paths.data, JSON.stringify(data));
  progress(`Data written to ${paths.data}`, started);

  if (!values["no-backup"]) {
    const manifest = await takeBackup(
      {
        ownerUrl: urls.ownerUrl,
        runtimeUrl: getEnv().DATABASE_URL,
        storage,
        tools: { pgDump: postgresTool("pg_dump"), pgRestore: postgresTool("pg_restore") },
      },
      path.resolve(paths.backup),
    );
    progress(`Backup of the database and ${manifest.files.length} files in ${paths.backup}`, started);
  }
  await closeDatabase();
}

const threadPages = new Map<string, LoadPage>();

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : "Unknown error");
  await closeDatabase().catch(() => undefined);
  process.exit(1);
});
