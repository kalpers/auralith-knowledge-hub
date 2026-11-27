import type { Block, ContentNode, PageContent, Task } from "./content";

export const MAX_TASK_TEXT = 300;

export type ExtractedTask = {
  taskId: string;
  assigneeUserId: string | null;
  due: string | null;
  checked: boolean;
  text: string;
};

const LISTS = new Set(["taskList", "bulletList", "orderedList"]);

/** The task's own words: its text, not the lists inside it. Mentions are left out. */
function ownText(task: Task): string {
  const parts: string[] = [];
  const step = (node: ContentNode) => {
    if (node.type === "text") parts.push(node.text);
    else if (node.type === "status") parts.push(` ${node.attrs.label} `);
    else if (node.type === "hardBreak") parts.push(" ");
    else parts.push(" ");
    if ("content" in node && !LISTS.has(node.type)) (node.content as ContentNode[] | undefined)?.forEach(step);
  };
  task.content.forEach((block: Block) => {
    if (!LISTS.has(block.type)) step(block as ContentNode);
  });
  const text = parts.join("").replace(/[\p{C}\s]+/gu, " ").trim();
  return [...text].slice(0, MAX_TASK_TEXT).join("");
}

/**
 * Every task in content that has an ID, the first of any repeated one, in document order (D8).
 * Publishing gives every task an ID, so in a version none is left out.
 */
export function extractTasks(content: PageContent): ExtractedTask[] {
  const found = new Map<string, ExtractedTask>();
  const step = (node: ContentNode) => {
    if (node.type === "taskItem" && node.attrs.id && !found.has(node.attrs.id)) {
      found.set(node.attrs.id, {
        taskId: node.attrs.id,
        assigneeUserId: node.attrs.assigneeId ?? null,
        due: node.attrs.due ?? null,
        checked: node.attrs.checked,
        text: ownText(node),
      });
    }
    if ("content" in node) (node.content as ContentNode[] | undefined)?.forEach(step);
  };
  content.content.forEach((block) => step(block as ContentNode));
  return [...found.values()];
}
