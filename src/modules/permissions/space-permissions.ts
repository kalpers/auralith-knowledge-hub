export const GRANTABLE_PERMISSIONS = [
  "space.view",
  "space.comment",
  "space.edit",
  "space.delete",
  "space.export",
  "space.administer",
] as const;

export type GrantablePermission = (typeof GRANTABLE_PERMISSIONS)[number];

/**
 * Come with administer. Removing access stays in an archived space, so access can still be taken
 * away. Managing templates (11.1) doesn't, as an archived space is read only.
 */
export type SpacePermission = GrantablePermission | "space.remove-access" | "space.manage-templates";

/** What each grant gives. Comment and edit are separate (6.2). */
export const IMPLIED_PERMISSIONS: Record<GrantablePermission, readonly SpacePermission[]> = {
  "space.view": ["space.view"],
  "space.comment": ["space.view", "space.comment"],
  "space.edit": ["space.view", "space.edit"],
  "space.delete": ["space.view", "space.delete"],
  "space.export": ["space.view", "space.export"],
  "space.administer": [...GRANTABLE_PERMISSIONS, "space.remove-access", "space.manage-templates"],
};

export const ARCHIVED_PERMISSIONS: readonly SpacePermission[] = [
  "space.view",
  "space.export",
  "space.remove-access",
];

export type SpacePrincipal =
  | { type: "user"; id: string }
  | { type: "group"; id: string }
  | { type: "sbu"; id: string }
  | { type: "everyone" };

const SHARE_LEVELS: readonly (readonly GrantablePermission[])[] = [
  ["space.view"],
  ["space.view", "space.comment"],
  ["space.view", "space.comment", "space.edit"],
];

/**
 * Whether a principal may hold exactly these permissions, for rules that don't need the database.
 * An empty list removes access, which is always allowed.
 */
export function mayHold(
  space: { type: "sbu" | "personal"; sbuId: string | null; ownerUserId: string | null },
  principal: SpacePrincipal,
  permissions: ReadonlySet<GrantablePermission>,
): boolean {
  if (permissions.size === 0) return true;
  if (!permissions.has("space.view")) return false;

  if (space.type === "personal") {
    if (principal.type === "everyone" || permissions.has("space.administer")) return false;
    return !(principal.type === "user" && principal.id === space.ownerUserId);
  }
  if (principal.type === "everyone") return permissions.size === 1;
  if (principal.type === "sbu" && principal.id !== space.sbuId) {
    return SHARE_LEVELS.some(
      (level) => level.length === permissions.size && level.every((item) => permissions.has(item)),
    );
  }
  return true;
}
