import Link from "next/link";

import { Page } from "@/components/signed-in-page";
import { TaskList } from "@/components/task-list";
import { requirePageAccount } from "@/http/current-actor";
import { loadTasksPage, pageText } from "@/http/page-data";
import { DONE_DAYS, MAX_LISTED_TASKS } from "@/modules/pages/tasks";

/** Tasks given to me on published pages I can view now (3.4, D9). */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requirePageAccount();
  const done = pageText((await searchParams).show) === "done";
  const tasks = await loadTasksPage(actor, done);

  return (
    <Page title="My tasks">
      <nav aria-label="Which tasks" className="mb-3 flex gap-3 underline">
        {done ? <Link href="/tasks">Open</Link> : <span aria-current="page">Open</span>}
        {done ? <span aria-current="page">Done</span> : <Link href="/tasks?show=done">Done</Link>}
      </nav>
      <p>
        {done
          ? `Tasks ticked in a version published in the last ${DONE_DAYS} days.`
          : "Soonest due first. Tasks are ticked in the editor and count once the page is published."}{" "}
        Up to {MAX_LISTED_TASKS}.
      </p>
      <TaskList tasks={tasks} empty={done ? "No done tasks." : "No open tasks."} />
    </Page>
  );
}
