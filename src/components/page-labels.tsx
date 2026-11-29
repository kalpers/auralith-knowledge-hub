"use client";

import { Tag, X } from "lucide-react";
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
    <section aria-label="Labels" className="my-4 flex flex-wrap items-center gap-2">
      <Tag aria-hidden size={15} className="text-muted" />
      {labels.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {labels.map((name) => (
            <li key={name} className="inline-flex items-center rounded-full bg-hover text-sm">
              <Link href={labelPath(name)} className="rounded-full py-0.5 pr-1.5 pl-2.5 hover:underline">
                {name}
              </Link>
              {mayChange && (
                <ActionForm
                  action={removeLabelAction}
                  submit={`Remove label ${name}`}
                  inline
                  iconOnly
                  kind="quiet"
                  icon={<X aria-hidden size={13} />}
                >
                  <input type="hidden" name="pageId" value={pageId} />
                  <input type="hidden" name="label" value={name} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No labels.</p>
      )}
      {mayChange && (
        <ActionForm action={addLabelsAction} submit="Add labels" inline kind="quiet">
          <input type="hidden" name="pageId" value={pageId} />
          <input
            name="labels"
            required
            maxLength={2000}
            list={listId}
            autoComplete="off"
            aria-label="Labels to add, apart by spaces"
            placeholder="New labels"
            onChange={(event) => void suggest(event.target.value)}
            className="h-8 w-40 rounded-md border border-control px-2 text-sm"
          />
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
