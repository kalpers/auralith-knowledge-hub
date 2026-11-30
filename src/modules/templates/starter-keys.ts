/** The ten starter templates (11.2). Their content is in starters.ts. */
export const STARTER_KEYS = [
  "meeting-notes",
  "how-to",
  "policy",
  "project-plan",
  "decision",
  "troubleshooting",
  "retrospective",
  "requirements",
  "runbook",
  "status-report",
] as const;
export type StarterKey = (typeof STARTER_KEYS)[number];

export const isStarterKey = (value: unknown): value is StarterKey =>
  (STARTER_KEYS as readonly unknown[]).includes(value);

export const TEMPLATE_SCOPES = ["organization", "sbu", "space"] as const;
export type TemplateScope = (typeof TEMPLATE_SCOPES)[number];
