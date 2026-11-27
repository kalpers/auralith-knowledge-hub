import { describe, expect, it } from "vitest";

import type { PageContent } from "./content";
import { extractTasks, MAX_TASK_TEXT } from "./task-rules";

const text = (value: string) => ({ type: "text", text: value });
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const task = (id: string | undefined, attrs: Record<string, unknown>, ...content: unknown[]) => ({
  type: "taskItem",
  attrs: { checked: false, ...(id && { id }), ...attrs },
  content,
});
const list = (...items: unknown[]) => ({ type: "taskList", content: items });
const doc = (...content: unknown[]) => ({ type: "doc", content }) as PageContent;

describe("tasks of a version (D8)", () => {
  it("lists each task with its own words, not its nested ones, in order", () => {
    const found = extractTasks(
      doc(
        list(
          task("a", { assigneeId: "u1", due: "2030-01-01" }, p(text("Write "), { type: "mention", attrs: { userId: "u2" } }, text(" the plan")), list(task("b", { checked: true }, p(text("Step"))))),
        ),
        { type: "columns", content: [{ type: "column", content: [list(task("c", {}, p({ type: "status", attrs: { label: "Late", color: "red" } })))] }] },
      ),
    );
    expect(found).toEqual([
      { taskId: "a", assigneeUserId: "u1", due: "2030-01-01", checked: false, text: "Write the plan" },
      { taskId: "b", assigneeUserId: null, due: null, checked: true, text: "Step" },
      { taskId: "c", assigneeUserId: null, due: null, checked: false, text: "Late" },
    ]);
  });

  it("keeps the first of a repeated ID, leaves out tasks without one, and cuts long text", () => {
    const long = "x".repeat(MAX_TASK_TEXT + 20);
    const found = extractTasks(doc(list(task("a", {}, p(text(long))), task("a", {}, p(text("again"))), task(undefined, {}, p(text("none"))))));
    expect(found).toHaveLength(1);
    expect([...found[0].text]).toHaveLength(MAX_TASK_TEXT);
  });
});
