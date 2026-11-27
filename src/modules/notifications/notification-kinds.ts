export const NOTIFICATION_KINDS = [
  "mention",
  "task",
  "share",
  "published",
  "access_requested",
  "restriction_removed",
  "reply",
  "comment",
  "verification_due",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Whether each kind is emailed, until the person chooses (D23). */
export const DEFAULT_EMAIL: Record<NotificationKind, boolean> = {
  mention: true,
  task: true,
  share: true,
  published: false,
  access_requested: true,
  restriction_removed: true,
  reply: true,
  comment: false,
  verification_due: true,
};

export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, string> = {
  mention: "Someone mentions me",
  task: "Someone gives me a task",
  share: "Someone shares a page with me",
  published: "Changes are published on what I watch",
  access_requested: "Someone asks for access that I can give",
  restriction_removed: "An administrator removes a restriction from my page",
  reply: "Someone replies to a comment thread I wrote in",
  comment: "Someone comments on what I watch",
  verification_due: "A page I own is due for review",
};
