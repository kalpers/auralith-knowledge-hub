import { PRODUCT_NAME } from "@/config/product";

import type { VisibleNotification } from "./visible";

type Described = Pick<
  VisibleNotification,
  "kind" | "actor" | "requester" | "title" | "spaceName"
> & { commentId?: string | null };

/** One line of text, whatever was typed. */
const line = (value: string) => value.replace(/[\p{C}\s]+/gu, " ").trim();

/** What happened, in one line. Used in the list and in email. */
export function notificationText(notice: Described): string {
  const actor = line(notice.actor);
  const title = notice.title === null ? "a restricted page" : line(notice.title);
  switch (notice.kind) {
    case "mention":
      return notice.commentId
        ? `${actor} mentioned you in a comment on ${title}`
        : `${actor} mentioned you on ${title}`;
    case "task":
      return `${actor} gave you a task on ${title}`;
    case "share":
      return `${actor} shared ${title} with you`;
    case "published":
      return `${actor} published changes to ${title}`;
    case "access_requested": {
      const requester = line(notice.requester ?? "");
      const asked =
        requester === actor ? `${actor} asked for access to` : `${actor} asked for access for ${requester} to`;
      return `${asked} ${title} in ${line(notice.spaceName)}`;
    }
    case "restriction_removed":
      return `${actor} removed a restriction from ${title}, so more people may view or edit it`;
    case "reply":
      return `${actor} replied to a comment thread on ${title}`;
    case "comment":
      return `${actor} commented on ${title}`;
    case "verification_due":
      return `${title}, which you own, is due for review. Verify it again or mark it Outdated`;
  }
}

/** Plain text, with a link. Never page content or change notes (D24). */
export function notificationEmail(
  notice: Described & { note: string | null },
  links: { page: string; choices: string },
): { subject: string; text: string } {
  const what = notificationText(notice);
  return {
    subject: what,
    text: [
      `${what}.`,
      links.page,
      ...(notice.note ? [`Note from ${line(notice.actor)}:\n${notice.note}`] : []),
      `Choose which emails ${PRODUCT_NAME} sends you:\n${links.choices}`,
      "",
    ].join("\n\n"),
  };
}
