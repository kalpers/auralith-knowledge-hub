import type { OfferedTemplate } from "@/modules/templates/templates";

const GROUPS: Record<OfferedTemplate["group"], string> = {
  space: "This space",
  sbu: "This SBU",
  organization: "Organization",
  starter: "Starter",
};

/** The template a new page starts from. Blank comes first (D19). */
export function TemplateField({ options }: { options: OfferedTemplate[] }) {
  const groups = (Object.keys(GROUPS) as OfferedTemplate["group"][])
    .map((group) => [group, options.filter((option) => option.group === group)] as const)
    .filter(([, items]) => items.length > 0);
  return (
    <label className="block w-full max-w-md text-sm font-medium">
      Template
      <select name="template" defaultValue="" className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2">
        <option value="">Blank page</option>
        {groups.map(([group, items]) => (
          <optgroup key={group} label={GROUPS[group]}>
            {items.map((option) => (
              <option key={option.choice} value={option.choice} title={option.description}>
                {option.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
