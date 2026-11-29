import Link from "next/link";

import type { ListedTask } from "@/modules/pages/tasks";

/** Tasks from published pages. Ticked in the editor, then published (C3). */
export function TaskList({ tasks, empty }: { tasks: ListedTask[]; empty: string }) {
  if (tasks.length === 0) return <p>{empty}</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {tasks.map((task) => (
        <li key={`${task.pageId}-${task.taskId}`}>
          <span>{task.checked ? "Done: " : ""}{task.text || "(no text)"}</span>
          <span className="text-sm text-muted">
            {task.due && ` · due ${task.due}`}
            {task.overdue && " · overdue"}
            {" · "}
            <Link href={task.path} className="text-link">
              {task.title}
            </Link>{" "}
            in {task.spaceName}
            {task.canEdit && (
              <>
                {" · "}
                <Link href={`${task.path}/edit`} className="text-link">
                  Edit to tick it
                </Link>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
