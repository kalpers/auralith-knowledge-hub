"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";

import { addLabelsAction, removeLabelAction, suggestLabelsAction } from "@/app/search/actions";

import { ActionForm } from "./action-form";

const labelPath = (name: string) => `/labels/${encodeURIComponent(name)}`;

/** A page's labels, shown to readers and changed by editors (D14). */
export function PageLabels({ pageId, labels, mayChange }: { pageId: string; labels: string[]; mayChange: boolean }) {
  const [suggested, setSuggested] = useState<string[]>([]);
  const listId = useId();
  const asked = useRef(0);

  async function suggest(value: string) {
    const last = value.split(/[\s,]+/u).at(-1) ?? "";
    const ask = ++asked.current;
    const answer = await suggestLabelsAction(last).catch(() => undefined);
    if (ask === asked.current && answer?.status === "done") setSuggested(answer.labels ?? []);
  }

  if (labels.length === 0 && !mayChange) return null;
  return (
    <section aria-label="Labels" className="my-3">
      {labels.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {labels.map((name) => (
            <li key={name} className="flex items-center gap-1 border px-2">
              <Link href={labelPath(name)} className="underline">
                {name}
              </Link>
              {mayChange && (
                <ActionForm action={removeLabelAction} submit={`Remove label ${name}`}>
                  <input type="hidden" name="pageId" value={pageId} />
                  <input type="hidden" name="label" value={name} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>No labels.</p>
      )}
      {mayChange && (
        <ActionForm action={addLabelsAction} submit="Add labels">
          <input type="hidden" name="pageId" value={pageId} />
          <label className="block w-full max-w-sm">
            Labels to add, apart by spaces
            <input
              name="labels"
              required
              maxLength={2000}
              list={listId}
              autoComplete="off"
              onChange={(event) => void suggest(event.target.value)}
              className="mt-1 block w-full border p-2"
            />
          </label>
          <datalist id={listId}>
            {suggested.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </ActionForm>
      )}
    </section>
  );
}
