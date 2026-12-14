import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { getDatabase } from "@/db";
import { AppError } from "@/infrastructure/errors/app-error";
import { listComments } from "@/modules/comments/listing";
import { getGroup, listOrganizationGroups, listSbuGroups } from "@/modules/groups/groups";
import { listAccessRequests, listMyPageRequests } from "@/modules/pages/access-requests";
import { listDiscardedDrafts } from "@/modules/pages/discarded-drafts";
import { getDraft, getPage, getTree, listPossibleParents } from "@/modules/pages/pages";
import { getSpaceSidebar, type SpaceSidebar } from "@/modules/pages/space-sidebar";
import type { TreeNode } from "@/modules/pages/tree";
import { getRestrictions, listHiddenRestrictions } from "@/modules/pages/restrictions";
import { findPeopleForPage } from "@/modules/pages/page-people";
import { pagePath } from "@/modules/pages/page-path";
import { getVerification } from "@/modules/pages/verification";
import { listFileTrash } from "@/modules/files/file-trash";
import { listPageFiles } from "@/modules/files/files";
import { listTrash } from "@/modules/pages/trash";
import { getImportPlace } from "@/modules/import-export/imports";
import { listEmbedSites } from "@/modules/organization/embed-sites";
import { listIconPacks } from "@/modules/drawing-icons/drawing-icons";
import { getTrashDays } from "@/modules/organization/retention";
import { getAuditAccess, listAuditEvents, type AuditScope } from "@/modules/auditing/audit-log";
import { decodeCursor, parseAuditFilter } from "@/modules/auditing/audit-rules";
import { screenLimitWait } from "./rate-limits";
import { getSettings } from "@/modules/organization/settings";
import { getUser, listUsers } from "@/modules/organization/users";
import { getProfile } from "@/modules/organization/profiles";
import { getHome, type HomeSection } from "@/modules/home/home";
import { listMyTasks } from "@/modules/pages/tasks";
import { getMyPreferences } from "@/modules/notifications/preferences";
import { getShareOptions } from "@/modules/notifications/sharing";
import { listNotifications } from "@/modules/notifications/notifications";
import { getPageWatch, getSpaceWatch, listMyWatches } from "@/modules/notifications/watching";
import type { Actor } from "@/modules/permissions/authorize";
import { getSbu, listSbuMembers, listSbus, reviewSbuAccess } from "@/modules/sbus/sbus";
import { getPageLabels, listLabelPages } from "@/modules/search/labels";
import { isFavorite, listFavorites, listRecent, recordVisit, type Target } from "@/modules/search/personal-lists";
import { authorName, getSearchOptions, search, type SearchInput } from "@/modules/search/search";
import { listArchivedSpaces } from "@/modules/spaces/space-admin";
import { listSpaceRequests } from "@/modules/spaces/space-requests";
import {
  getSpace,
  getSpaceAccess,
  listPlacementSpaces,
  listSpaces,
  searchPeople,
} from "@/modules/spaces/spaces";
import { previewMoveToSpace } from "@/workflows/move-page";
import type { TemplateTarget } from "@/modules/permissions/template-access";
import {
  getTemplate,
  listSaveTargets,
  listScopeTemplates,
  listTemplatesForSpace,
} from "@/modules/templates/templates";
import { previewRemoval } from "@/modules/versions/removal";
import { compareVersions, getVersion, listVersions } from "@/modules/versions/versions";

import { loadForPage } from "./current-actor";

/** An ID from an address. A malformed one looks the same as a missing one. */
export function pageId(value: string): string {
  if (!z.uuid().safeParse(value).success) notFound();
  return value;
}

/** A version number from an address. A malformed one looks the same as a missing one. */
export function pageNumber(value: string | string[] | undefined): number {
  if (typeof value !== "string" || !/^[1-9]\d{0,8}$/.test(value)) notFound();
  return Number(value);
}

export const optionalNumber = (value: string | string[] | undefined) =>
  value === undefined ? undefined : pageNumber(value);

/** A single search parameter. */
export function pageText(value: string | string[] | undefined, max = 100): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/** An optional ID from an address. A malformed one is ignored. */
export function optionalId(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && z.uuid().safeParse(value).success ? value : undefined;
}

export const loadProfilePage = (actor: Actor, userId: string) =>
  loadForPage(() => getProfile(getDatabase(), actor, userId));

export const loadTasksPage = (actor: Actor, done: boolean) =>
  loadForPage(() => listMyTasks(getDatabase(), actor, { done }));

export const loadHomePage = (actor: Actor, more?: HomeSection) =>
  loadForPage(() => getHome(getDatabase(), actor, { more }));

export const loadUsersPage = (actor: Actor) => loadForPage(() => listUsers(getDatabase(), actor));

export const loadUserPage = (actor: Actor, userId: string) =>
  loadForPage(() => getUser(getDatabase(), actor, userId));

export const loadSettingsPage = (actor: Actor) =>
  loadForPage(async () => ({
    ...(await getSettings(getDatabase(), actor)),
    embedSites: await listEmbedSites(getDatabase(), actor),
  }));

export const loadDrawingIconsPage = (actor: Actor) => loadForPage(() => listIconPacks(getDatabase(), actor));

export const loadSbusPage = (actor: Actor) => loadForPage(() => listSbus(getDatabase(), actor));

export const loadSbuPage = (actor: Actor, sbuId: string) =>
  loadForPage(async () => {
    const sbu = await getSbu(getDatabase(), actor, sbuId);
    const may = new Set(sbu.permissions);
    return {
      sbu,
      members: may.has("sbu.view-members")
        ? await listSbuMembers(getDatabase(), actor, sbuId)
        : undefined,
      groups: may.has("sbu.manage-groups")
        ? await listSbuGroups(getDatabase(), actor, sbuId)
        : undefined,
      spaces: await listSpaces(getDatabase(), actor, { sbuId }),
    };
  });

export const loadSbuPersonPage = (actor: Actor, sbuId: string, userId: string) =>
  loadForPage(async () => ({
    sbu: await getSbu(getDatabase(), actor, sbuId),
    review: await reviewSbuAccess(getDatabase(), actor, { sbuId, userId }),
  }));

export const loadOrganizationGroupsPage = (actor: Actor) =>
  loadForPage(() => listOrganizationGroups(getDatabase(), actor));

export const loadGroupPage = (actor: Actor, groupId: string, find: string) =>
  loadForPage(async () => {
    const group = await getGroup(getDatabase(), actor, groupId);
    const inGroup = new Set(group.members.map((member) => member.userId));
    const candidates = group.sbuId
      ? (await listSbuMembers(getDatabase(), actor, group.sbuId))
          .filter((member) => member.status === "active")
          .map((member) => ({ id: member.userId, name: member.name, email: member.email }))
      : find
        ? await searchPeople(getDatabase(), actor, find)
        : [];
    return { group, candidates: candidates.filter((person) => !inGroup.has(person.id)) };
  });

export const loadSpacesPage = (actor: Actor) => loadForPage(() => listSpaces(getDatabase(), actor));

export const loadSpacePage = (actor: Actor, spaceId: string) =>
  loadForPage(async () => ({
    space: await getSpace(getDatabase(), actor, spaceId),
    tree: await getTree(getDatabase(), actor, spaceId),
    watch: await getSpaceWatch(getDatabase(), actor, spaceId),
    favorite: await isFavorite(getDatabase(), actor, { spaceId }),
  }));

/**
 * The space sidebar on space and page screens (Phase 16, D7, C2): the space and the same filtered
 * tree as the space home.
 */
export const loadSpaceSidebar = (actor: Actor, spaceId: string, tree?: TreeNode[]) =>
  loadForPage(() => spaceSidebar(actor, spaceId, tree));

/**
 * The sidebar for a screen that belongs to a space but that some people may open without viewing
 * the space, such as its settings for an SBU administrator. Left out for them.
 */
export async function loadOptionalSpaceSidebar(actor: Actor, spaceId: string) {
  try {
    return await spaceSidebar(actor, spaceId);
  } catch (error) {
    if (error instanceof AppError) return undefined;
    throw error;
  }
}

const spaceSidebar = (actor: Actor, spaceId: string, tree?: TreeNode[]) => getSpaceSidebar(getDatabase(), actor, spaceId, tree);

export type SpaceSidebarData = SpaceSidebar;

export const loadPageWatch = (actor: Actor, pageId: string) =>
  loadForPage(() => getPageWatch(getDatabase(), actor, pageId));

export const loadNotificationsPage = (actor: Actor, before: string) =>
  loadForPage(() =>
    listNotifications(getDatabase(), actor, { before: before ? pageId(before) : undefined }),
  );

export const loadNotificationChoicesPage = (actor: Actor) =>
  loadForPage(async () => ({
    preferences: await getMyPreferences(getDatabase(), actor),
    watches: await listMyWatches(getDatabase(), actor),
  }));

export async function loadSharePage(actor: Actor, spaceId: string, slug: string) {
  const { page } = await loadPage(actor, spaceId, slug);
  return loadForPage(async () => ({
    pageId: page.id,
    ...(await getShareOptions(getDatabase(), actor, page.id)),
  }));
}

export async function loadVerifyPage(actor: Actor, spaceId: string, slug: string, find: string) {
  const { page } = await loadPage(actor, spaceId, slug);
  return loadForPage(async () => ({
    page: { id: page.id, title: page.title, path: pagePath(page), published: page.published },
    ...(await getVerification(getDatabase(), actor, page.id)),
    candidates:
      find.trim().length >= 2
        ? await findPeopleForPage(getDatabase(), actor, { pageId: page.id, query: find, for: "owning" })
        : [],
  }));
}

export async function loadSaveAsTemplatePage(actor: Actor, spaceId: string, slug: string) {
  const { page } = await loadPage(actor, spaceId, slug);
  return loadForPage(() => listSaveTargets(getDatabase(), actor, page.id));
}

export const loadScopeTemplatesPage = (actor: Actor, target: TemplateTarget) =>
  loadForPage(() => listScopeTemplates(getDatabase(), actor, target));

export const loadTemplatePage = (actor: Actor, templateId: string) =>
  loadForPage(() => getTemplate(getDatabase(), actor, templateId));

/** For a New page form, shown only to people who can make pages in the space. */
export const loadTemplateChoices = (actor: Actor, spaceId: string) =>
  loadForPage(() => listTemplatesForSpace(getDatabase(), actor, spaceId));

/** A slug from an address, which arrives encoded. */
export function pageSlug(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    notFound();
  }
}

/** Follows old addresses. */
export async function loadPage(actor: Actor, spaceId: string, slug: string) {
  const result = await loadForPage(() => getPage(getDatabase(), actor, { spaceId, slug }));
  if (result.redirectTo !== undefined) redirect(result.redirectTo);
  return result;
}

export const loadPageExtras = (actor: Actor, pageId: string) =>
  loadForPage(async () => ({
    labels: await getPageLabels(getDatabase(), actor, pageId),
    favorite: await isFavorite(getDatabase(), actor, { pageId }),
  }));

/** After a screen has loaded its data. Never stops it from showing (D19). */
export const markVisited = (actor: Actor, target: Target) => recordVisit(getDatabase(), actor, target);

export const loadSearchPage = async (actor: Actor, input: SearchInput) => {
  // Phase 17 D11: 60 searches a minute per person.
  const limitedFor = await screenLimitWait(actor, "search");
  return loadForPage(async () => ({
    ...(limitedFor > 0
      ? { results: [] as Awaited<ReturnType<typeof search>>["results"], hasMore: false }
      : await search(getDatabase(), actor, input)),
    limitedFor,
    options: await getSearchOptions(getDatabase(), actor),
    authorName: input.authorId ? await authorName(getDatabase(), actor, input.authorId) : null,
  }));
};

export const loadLabelPage = (actor: Actor, input: Parameters<typeof listLabelPages>[2]) =>
  loadForPage(async () => ({
    ...(await listLabelPages(getDatabase(), actor, input)),
    options: await getSearchOptions(getDatabase(), actor),
  }));

export const loadFavoritesPage = (actor: Actor) => loadForPage(() => listFavorites(getDatabase(), actor));

export const loadRecentPage = (actor: Actor) => loadForPage(() => listRecent(getDatabase(), actor));

export const loadPageComments = (actor: Actor, pageId: string) =>
  loadForPage(() => listComments(getDatabase(), actor, { pageId, view: "page" }));

export const loadPageRequests = (actor: Actor, pageId: string) =>
  loadForPage(() => listMyPageRequests(getDatabase(), actor, pageId));

export const loadEditPage = (actor: Actor, spaceId: string, slug: string) =>
  loadForPage(() => getDraft(getDatabase(), actor, { spaceId, slug }));

export const loadDraftsPage = (actor: Actor, spaceId: string, slug: string, show: string) =>
  loadForPage(() =>
    listDiscardedDrafts(getDatabase(), actor, {
      spaceId,
      slug,
      showId: show ? pageId(show) : undefined,
    }),
  );

/** With `to`, also where the page could go in that space, and what a move there would meet. */
export async function loadOrganizePage(actor: Actor, spaceId: string, slug: string, to?: string) {
  const result = await loadPage(actor, spaceId, slug);
  return loadForPage(async () => {
    const parents = await listPossibleParents(getDatabase(), actor, spaceId);
    const spaces = (await listPlacementSpaces(getDatabase(), actor)).filter(
      (space) => space.id !== spaceId,
    );
    const target = spaces.find((space) => space.id === to);
    return {
      ...result,
      parents,
      spaces,
      target: target && {
        ...target,
        parents: await listPossibleParents(getDatabase(), actor, target.id),
        move: result.permissions.includes("page.delete")
          ? await previewMoveToSpace(getDatabase(), actor, { pageId: result.page.id, spaceId: target.id })
          : undefined,
      },
    };
  });
}

export const loadSpaceRequestsPage = (actor: Actor) =>
  loadForPage(() => listSpaceRequests(getDatabase(), actor));

export const loadArchivedSpacesPage = (actor: Actor) =>
  loadForPage(() => listArchivedSpaces(getDatabase(), actor));

/** For someone who can export the space (D21). */
export const loadSpaceCopyPage = (actor: Actor, spaceId: string) =>
  loadForPage(async () => {
    const space = await getSpace(getDatabase(), actor, spaceId);
    if (!space.permissions.includes("space.export")) notFound();
    return { space, sbus: await listSbus(getDatabase(), actor) };
  });

/** For someone who may create pages there (Phase 15 D12). */
export const loadImportPage = (actor: Actor, spaceId: string, parentId: string | null) =>
  loadForPage(() => getImportPlace(getDatabase(), actor, { spaceId, parentId }));

export async function loadRestrictionsPage(
  actor: Actor,
  spaceId: string,
  slug: string,
  find: string,
) {
  const { page } = await loadPage(actor, spaceId, slug);
  return loadForPage(async () => ({
    page,
    ...(await getRestrictions(getDatabase(), actor, page.id)),
    people: find ? await searchPeople(getDatabase(), actor, find) : [],
  }));
}

export const loadPageFiles = (actor: Actor, pageId: string) =>
  loadForPage(() => listPageFiles(getDatabase(), actor, pageId));

export const loadTrashPage = (actor: Actor, spaceId: string) =>
  loadForPage(async () => ({
    pages: await listTrash(getDatabase(), actor, spaceId),
    files: await listFileTrash(getDatabase(), actor, spaceId),
    trashDays: await getTrashDays(getDatabase(), actor),
  }));

export const loadRequestsPage = (actor: Actor, spaceId: string) =>
  loadForPage(async () => ({
    requests: await listAccessRequests(getDatabase(), actor, spaceId),
    restrictions: await listHiddenRestrictions(getDatabase(), actor, spaceId),
  }));

export const loadSpaceSettingsPage = (actor: Actor, spaceId: string, find: string) =>
  loadForPage(async () => {
    const space = await getSpace(getDatabase(), actor, spaceId);
    return {
      space,
      access: await getSpaceAccess(getDatabase(), actor, spaceId),
      people: find ? await searchPeople(getDatabase(), actor, find) : [],
      // For asking to move it (D16).
      sbus: space.mayManage ? await listSbus(getDatabase(), actor) : [],
    };
  });

/** Follows old addresses, for someone who may view the page. */
function followOld(page: { slug: string; path: string }, slug: string, rest: string): void {
  if (page.slug !== slug.normalize("NFC")) redirect(`${page.path}/history${rest}`);
}

export async function loadHistoryPage(
  actor: Actor,
  spaceId: string,
  slug: string,
  before: number | undefined,
) {
  const result = await loadForPage(() =>
    listVersions(getDatabase(), actor, { spaceId, slug, before }),
  );
  followOld(result.page, slug, "");
  return result;
}

export async function loadVersionPage(
  actor: Actor,
  spaceId: string,
  slug: string,
  number: number,
) {
  const result = await loadForPage(() =>
    getVersion(getDatabase(), actor, { spaceId, slug, number }),
  );
  followOld(result.page, slug, `/${number}`);
  return result;
}

export async function loadComparisonPage(
  actor: Actor,
  spaceId: string,
  slug: string,
  numbers: [number, number],
) {
  const result = await loadForPage(() =>
    compareVersions(getDatabase(), actor, { spaceId, slug, numbers }),
  );
  followOld(result.page, slug, `/compare?from=${numbers[0]}&to=${numbers[1]}`);
  return result;
}

export const loadRemovalPage = (
  actor: Actor,
  spaceId: string,
  slug: string,
  numbers: number[],
  deleteDiscarded: boolean,
) =>
  loadForPage(async () => {
    const { page } = await listVersions(getDatabase(), actor, { spaceId, slug });
    return {
      pageId: page.id,
      ...(await previewRemoval(getDatabase(), actor, {
        pageId: page.id,
        numbers,
        deleteDiscarded,
      })),
    };
  });

type AuditParams = Record<string, string | string[] | undefined>;

/** The audit log for organization admins or one SBU's admins (13.7, Phase 17 D1 to D3). */
export const loadAuditPage = (actor: Actor, scope: AuditScope, params: AuditParams) =>
  loadForPage(async () => {
    const parsed = parseAuditFilter((name) => pageText(params[name]) || undefined);
    // An SBU's own log is already that SBU's.
    const filter = scope.type === "sbu" ? { ...parsed, sbuId: undefined } : parsed;
    const cursor =
      decodeCursor(pageText(params.older), "older") ?? decodeCursor(pageText(params.newer), "newer");
    const listing = await listAuditEvents(getDatabase(), actor, { scope, filter, cursor });
    const sbus = scope.type === "organization" ? await listSbus(getDatabase(), actor) : undefined;
    const names = {
      actor: listing.entries.find((entry) => entry.actor.id === filter.actorUserId)?.actor.label,
      target: listing.entries.find((entry) => entry.target.id === filter.targetId)?.target.label,
    };
    return { listing, filter, sbus, names };
  });

/** Where the viewer may read the audit log, for links on other screens (Phase 17 D3). */
export const loadAuditAccess = (actor: Actor, spaceId?: string) =>
  getAuditAccess(getDatabase(), actor, { spaceId });
