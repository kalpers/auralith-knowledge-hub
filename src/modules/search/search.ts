import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { labels, pageLabels, sbus, spaces, users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pagePath } from "@/modules/pages/page-path";
import type { VerificationState } from "@/modules/pages/verification-rules";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { pageAccess } from "@/modules/permissions/page-access";
import { spaceFilter } from "@/modules/permissions/space-access";

import { searchLanguage } from "./entries";
import { listRecent, type ListedItem } from "./personal-lists";
import {
  MATCH_END,
  OUTDATED_WEIGHT,
  VERIFIED_WEIGHT,
  type VerificationFilter,
  MATCH_START,
  PER_SCREEN,
  prefixQuery,
  queryText,
  splitExcerpt,
  type ExcerptPart,
  type SearchKind,
  type SearchLanguage,
} from "./search-rules";

const MAX_SCREENS = 50;
const QUICK = 5;

/**
 * The rows a person may see (D3, D4), with what they may do on each page. The only definition of
 * search visibility: results, counts and author choices all use it.
 *
 * - The page: through the page engine, published (C2) and not in the trash.
 * - A comment: not deleted, in a thread the person may read (`modules/comments/visible.ts`).
 * - A file: not in the trash, with a version the person may see (`permissions/file-access.ts`).
 */
function visibleEntries(userId: string, includeArchived: boolean, matching: SQL = sql`true`): SQL {
  return sql`(
    with access as materialized (
      select a.page_id, bool_or(a.permission = 'page.edit') as can_edit
      from ${pageAccess(userId)} a
      where a.permission in ('page.view', 'page.edit')
      group by a.page_id
      having bool_or(a.permission = 'page.view')
    )
    select e.*, x.can_edit, p.space_id, p.title as page_title, p.slug, s.sbu_id, s.status = 'archived' as archived,
      ${verificationOf(sql`p`)} as verification
    from search_entries e
    join access x on x.page_id = e.page_id
    join pages p on p.id = e.page_id
    join spaces s on s.id = p.space_id
    where ${matching} and p.current_version is not null
      ${includeArchived ? sql`` : sql`and s.status = 'active'`}
      and (e.kind <> 'comment' or exists (
        select 1 from comments c join comment_threads t on t.id = c.thread_id
        where c.id = e.comment_id and c.deleted_at is null and (
          x.can_edit or t.kind = 'page' or t.started_on = 'version' or t.marked_version is not null
        )
      ))
      and (e.kind <> 'file' or exists (
        select 1 from files f join file_versions v on v.file_id = f.id
        where f.id = e.file_id and f.trashed_at is null and (x.can_edit or v.visible_to_readers)
      ))
  )`;
}

/** A page's state as readers see it (Phase 13 D1, D4): needs review from the day after its date. */
function verificationOf(page: SQL): SQL {
  return sql`case
    when ${page}.verification_status = 'outdated' then 'outdated'
    when ${page}.verification_status = 'verified' and ${page}.valid_until < (now() at time zone 'utc')::date then 'needs_review'
    when ${page}.verification_status = 'verified' then 'verified'
  end`;
}

/**
 * Title matches first, then relevance, then the newest (D6). Within each, Verified pages rise and
 * Outdated ones sink (8.3, Phase 13 D19).
 */
function ranking(query: SQL): SQL {
  // A title match is a match among the title's words, which alone have weight A (D1). ts_rank,
  // because ts_rank_cd took 2 seconds for a word on 65,000 rows, and ts_rank 33 ms.
  const weight = sql`case e.verification when 'verified' then ${VERIFIED_WEIGHT}::real when 'outdated' then ${OUTDATED_WEIGHT}::real else 1 end`;
  return sql`(ts_rank('{0, 0, 0, 1}', e.vector, ${query}) > 0) desc,
    ts_rank(e.vector, ${query}) * ${weight} desc, e.changed_at desc, e.id`;
}

export type SearchInput = {
  query: string;
  kinds?: SearchKind[];
  sbuId?: string;
  spaceId?: string;
  authorId?: string;
  labels?: string[];
  since?: Date;
  until?: Date;
  includeArchived?: boolean;
  /** The page's state, for its page, comment and file results (Phase 13 D18). */
  verification?: VerificationFilter;
  /** From 1. */
  screen?: number;
};

export type SearchResult = {
  kind: SearchKind;
  pageId: string;
  title: string;
  path: string;
  spaceId: string;
  spaceName: string;
  archived: boolean;
  changedAt: Date;
  fileName: string | null;
  labels: string[];
  verification: VerificationState | null;
  excerpt: ExcerptPart[];
};

type Row = {
  kind: SearchKind;
  page_id: string;
  comment_id: string | null;
  file_id: string | null;
  title: string;
  page_title: string;
  slug: string;
  space_id: string;
  space_name: string;
  archived: boolean;
  changed_at: Date | string;
  verification: VerificationState | null;
  excerpt: string;
};

function filters(input: SearchInput): SQL {
  const parts: SQL[] = [sql`true`];
  if (input.kinds && input.kinds.length > 0) {
    parts.push(sql`e.kind in (${sql.join(input.kinds.map((kind) => sql`${kind}`), sql`, `)})`);
  }
  if (input.sbuId) parts.push(sql`e.sbu_id = ${input.sbuId}`);
  if (input.verification === "none") parts.push(sql`e.verification is null`);
  else if (input.verification) parts.push(sql`e.verification = ${input.verification}`);
  if (input.spaceId) parts.push(sql`e.space_id = ${input.spaceId}`);
  if (input.since) parts.push(sql`e.changed_at >= ${input.since.toISOString()}::timestamptz`);
  if (input.until) parts.push(sql`e.changed_at < ${input.until.toISOString()}::timestamptz`);
  if (input.authorId) {
    parts.push(sql`(
      (e.kind <> 'file' and ${input.authorId}::uuid = any(e.author_user_ids))
      or (e.kind = 'file' and exists (
        select 1 from file_versions v
        where v.file_id = e.file_id and v.uploaded_by_user_id = ${input.authorId} and (e.can_edit or v.visible_to_readers)
      ))
    )`);
  }
  for (const label of input.labels ?? []) {
    // Rows of pages with every label chosen (D7).
    parts.push(sql`exists (
      select 1 from page_labels pl join labels l on l.id = pl.label_id
      where pl.page_id = e.page_id and l.name = ${label}
    )`);
  }
  return sql.join(parts, sql` and `);
}

/** Full-text search of what the person may see (8.1 to 8.3). */
export async function search(
  database: Database,
  actor: Actor | null,
  input: SearchInput,
): Promise<{ results: SearchResult[]; hasMore: boolean }> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const text = queryText(input.query);
    if (text === "") return { results: [], hasMore: false };
    const language = await searchLanguage(tx, user.organizationId);
    const screen = Math.min(Math.max(1, Math.trunc(input.screen ?? 1)), MAX_SCREENS);
    const headline = `StartSel=${MATCH_START}, StopSel=${MATCH_END}, MaxWords=30, MinWords=12, MaxFragments=2, FragmentDelimiter=" … "`;
    // Written out where it is used, so PostgreSQL finds matches through the index.
    const query = sql`websearch_to_tsquery(${language}::regconfig, ${text})`;
    const rows = await tx.execute<Row>(sql`
      with found as (
        select e.*
        from ${visibleEntries(user.id, Boolean(input.includeArchived), sql`e.vector @@ ${query}`)} e
        where ${filters(input)}
        order by ${ranking(query)}
        offset ${(screen - 1) * PER_SCREEN}
        limit ${PER_SCREEN + 1}
      )
      select e.kind, e.page_id, e.comment_id, e.file_id, e.title, e.page_title, e.slug, e.space_id, e.archived, e.changed_at, e.verification,
        coalesce(s.name, o.name || ' (personal space)') as space_name,
        ts_headline(${language}::regconfig, case when e.body = '' then e.title else e.body end, ${query}, ${headline}) as excerpt
      from found e
      join spaces s on s.id = e.space_id
      left join users o on o.id = s.owner_user_id
      order by ${ranking(query)}
    `);
    const shown = rows.slice(0, PER_SCREEN);
    const pageIds = [...new Set(shown.filter(({ kind }) => kind === "page").map(({ page_id }) => page_id))];
    const labelRows =
      pageIds.length === 0
        ? []
        : await tx
            .select({ pageId: pageLabels.pageId, name: labels.name })
            .from(pageLabels)
            .innerJoin(labels, eq(labels.id, pageLabels.labelId))
            .where(inArray(pageLabels.pageId, pageIds))
            .orderBy(asc(labels.name));
    const results = shown.map((row): SearchResult => {
      const path = pagePath({ spaceId: row.space_id, slug: row.slug });
      return {
        kind: row.kind,
        pageId: row.page_id,
        title: row.page_title,
        path: row.comment_id ? `${path}#comment-${row.comment_id}` : path,
        spaceId: row.space_id,
        spaceName: row.space_name,
        archived: row.archived,
        changedAt: new Date(row.changed_at),
        fileName: row.kind === "file" ? row.title : null,
        labels: labelRows.filter(({ pageId }) => pageId === row.page_id).map(({ name }) => name),
        verification: row.verification,
        excerpt: splitExcerpt(row.excerpt),
      };
    });
    return { results, hasMore: rows.length > PER_SCREEN && screen < MAX_SCREENS };
  });
}

const owner = alias(users, "space_owner");
const displayName = sql<string>`coalesce(${spaces.name}, ${owner.name} || ' (personal space)')`;

/** The SBUs and spaces the person can see, to filter by (D7). */
export async function getSearchOptions(database: Database, actor: Actor | null) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const shown = await tx
      .select({ id: spaces.id, name: displayName, sbuId: spaces.sbuId, sbuName: sbus.name, archived: sql<boolean>`${spaces.status} = 'archived'` })
      .from(spaces)
      .leftJoin(sbus, eq(sbus.id, spaces.sbuId))
      .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
      .where(spaceFilter(user.id, "space.view"))
      .orderBy(asc(sql`lower(${displayName})`), asc(spaces.id));
    const sbuList = new Map<string, string>();
    for (const space of shown) if (space.sbuId && space.sbuName) sbuList.set(space.sbuId, space.sbuName);
    return {
      spaces: shown.map(({ id, name, archived }) => ({ id, name, archived })),
      sbus: [...sbuList].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

/** People by name who wrote something the person may see, to filter by. Names only, no email. */
export async function findAuthors(
  database: Database,
  actor: Actor | null,
  query: string,
): Promise<{ id: string; name: string }[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const text = query.trim().toLowerCase().slice(0, 100);
    if ([...text].length < 2) return [];
    const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = await tx.execute<{ id: string; name: string }>(sql`
      select u.id, u.name from users u
      where u.organization_id = ${user.organizationId} and lower(u.name) like ${pattern}
        and exists (
          select 1 from ${visibleEntries(user.id, true)} e
          where e.kind <> 'file' and u.id = any(e.author_user_ids)
        )
      order by lower(u.name), u.id
      limit 10
    `);
    return [...rows];
  });
}

/** A name for an author already chosen. Anyone's name, as pages show them. */
export async function authorName(database: Database, actor: Actor | null, userId: string): Promise<string | null> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const [row] = await tx
      .select({ name: users.name })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.organizationId, user.organizationId)));
    return row?.name ?? null;
  });
}

export type QuickResult = { kind: "page" | "space"; id: string; title: string; path: string; spaceName: string; archived: boolean };

async function quickPages(tx: Transaction, userId: string, language: SearchLanguage, query: string): Promise<QuickResult[]> {
  const rows = await tx.execute<{ id: string; title: string; slug: string; space_id: string; space_name: string; archived: boolean }>(sql`
    with q as (select to_tsquery(${language}::regconfig, ${query}) as query)
    select p.id, p.title, p.slug, p.space_id, s.status = 'archived' as archived,
      coalesce(s.name, o.name || ' (personal space)') as space_name
    from pages p
    cross join q
    join spaces s on s.id = p.space_id
    left join users o on o.id = s.owner_user_id
    where to_tsvector(${language}::regconfig, p.title) @@ q.query
      and p.id in (select a.page_id from ${pageAccess(userId)} a where a.permission = 'page.view')
    order by ts_rank(to_tsvector(${language}::regconfig, p.title), q.query) desc, lower(p.title), p.id
    limit ${QUICK}
  `);
  return rows.map((row) => ({
    kind: "page",
    id: row.id,
    title: row.title,
    path: pagePath({ spaceId: row.space_id, slug: row.slug }),
    spaceName: row.space_name,
    archived: row.archived,
  }));
}

async function quickSpaces(tx: Transaction, userId: string, language: SearchLanguage, query: string): Promise<QuickResult[]> {
  const vector = sql`to_tsvector(${language}::regconfig, ${displayName})`;
  const tsquery = sql`to_tsquery(${language}::regconfig, ${query})`;
  const rows = await tx
    .select({ id: spaces.id, name: displayName, archived: sql<boolean>`${spaces.status} = 'archived'` })
    .from(spaces)
    .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
    .where(and(sql`${vector} @@ ${tsquery}`, spaceFilter(userId, "space.view")))
    .orderBy(sql`ts_rank(${vector}, ${tsquery}) desc`, asc(sql`lower(${displayName})`), asc(spaces.id))
    .limit(QUICK);
  return rows.map((row) => ({ kind: "space", id: row.id, title: row.name, path: `/spaces/${row.id}`, spaceName: row.name, archived: row.archived }));
}

/**
 * Ctrl+K (8.4): with nothing typed, recent items. Otherwise page titles and space names by words
 * and their starts, as the tree and space list show them (C2).
 */
export async function quickFind(
  database: Database,
  actor: Actor | null,
  query: string,
): Promise<{ recent: ListedItem[]; pages: QuickResult[]; spaces: QuickResult[] }> {
  const tsquery = prefixQuery(query);
  if (!tsquery) return { recent: await listRecent(database, actor, { limit: 8 }), pages: [], spaces: [] };
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const language = await searchLanguage(tx, user.organizationId);
    return {
      recent: [],
      pages: await quickPages(tx, user.id, language, tsquery),
      spaces: await quickSpaces(tx, user.id, language, tsquery),
    };
  });
}
