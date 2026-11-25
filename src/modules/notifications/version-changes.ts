import { visitContent, type PageContent } from "@/modules/pages/content";

/** How many times each person is mentioned. */
function mentionCounts(content: PageContent): Map<string, number> {
  const counts = new Map<string, number>();
  visitContent(content, (node) => {
    if (node.type !== "mention") return;
    counts.set(node.attrs.userId, (counts.get(node.attrs.userId) ?? 0) + 1);
  });
  return counts;
}

/** Who each open task belongs to, by its ID. */
function openTasks(content: PageContent): Map<string, string> {
  const tasks = new Map<string, string>();
  visitContent(content, (node) => {
    if (node.type !== "taskItem" || node.attrs.checked) return;
    const { id, assigneeId } = node.attrs;
    if (id && assigneeId) tasks.set(id, assigneeId);
  });
  return tasks;
}

/** Who had each task before, done or not. Ticking and unticking doesn't assign it again. */
function assignees(content: PageContent): Map<string, string | undefined> {
  const tasks = new Map<string, string | undefined>();
  visitContent(content, (node) => {
    if (node.type === "taskItem" && node.attrs.id) tasks.set(node.attrs.id, node.attrs.assigneeId);
  });
  return tasks;
}

/** People mentioned more often than before, and people newly given an open task (D4, D5). */
export function newlyNamed(
  before: PageContent | undefined,
  after: PageContent,
): { mentioned: Set<string>; assigned: Set<string> } {
  const earlier = before ? mentionCounts(before) : new Map<string, number>();
  const had = before ? assignees(before) : new Map<string, string | undefined>();
  const mentioned = [...mentionCounts(after)].filter(([id, count]) => count > (earlier.get(id) ?? 0));
  const assigned = [...openTasks(after)].filter(([id, person]) => had.get(id) !== person);
  return {
    mentioned: new Set(mentioned.map(([id]) => id)),
    assigned: new Set(assigned.map(([, person]) => person)),
  };
}
