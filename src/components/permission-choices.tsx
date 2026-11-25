import type { GrantablePermission } from "@/modules/permissions/space-permissions";

const LABELS: Record<GrantablePermission, string> = {
  "space.view": "View",
  "space.comment": "Comment",
  "space.edit": "Create and edit",
  "space.delete": "Delete",
  "space.export": "Export",
  "space.administer": "Administer",
};

export function permissionLabel(permission: GrantablePermission): string {
  return LABELS[permission];
}

export function PermissionChoices({
  options,
  selected,
}: {
  options: readonly GrantablePermission[];
  selected: readonly GrantablePermission[];
}) {
  return (
    <fieldset>
      <legend className="sr-only">Permissions</legend>
      {options.map((permission) => (
        // Keyed by state, so saved choices replace the form's first ones.
        <label key={`${permission}-${selected.includes(permission)}`} className="mr-3">
          <input
            type="checkbox"
            name="permission"
            value={permission}
            defaultChecked={selected.includes(permission)}
          />{" "}
          {LABELS[permission]}
        </label>
      ))}
    </fieldset>
  );
}
