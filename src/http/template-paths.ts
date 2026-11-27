import type { TemplateTarget } from "@/modules/permissions/template-access";

/** Where a scope's templates are listed. */
export function targetPath(target: TemplateTarget): string {
  if (target.scope === "sbu") return `/sbus/${target.sbuId}/templates`;
  if (target.scope === "space") return `/spaces/${target.spaceId}/templates`;
  return "/admin/templates";
}

/** A target as a form sends it: "organization", "sbu:<id>" or "space:<id>". */
export function targetValue(target: TemplateTarget): string {
  if (target.scope === "sbu") return `sbu:${target.sbuId}`;
  if (target.scope === "space") return `space:${target.spaceId}`;
  return "organization";
}
