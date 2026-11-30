"use client";

import { Search as SearchIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { quickFindAction } from "@/app/search/actions";

import { buttonClass } from "./fields";

type Item = { key: string; title: string; detail: string; path: string };
type Found = { recent: Item[]; pages: Item[]; spaces: Item[] };

const WAIT = 150;

/**
 * Ctrl+K, or Cmd+K on a Mac, finds pages, spaces and recent items (8.4, D12). Works with the
 * keyboard alone: arrows move, Enter opens and Escape closes.
 */
export function QuickFind() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>({ recent: [], pages: [], spaces: [] });
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState("");
  const listId = useId();
  const asked = useRef(0);

  const searchItem: Item[] = query.trim() ? [{ key: "search", title: `Search for "${query.trim()}"`, detail: "All results", path: `/search?q=${encodeURIComponent(query.trim())}` }] : [];
  const items = [...found.recent, ...found.pages, ...found.spaces, ...searchItem];

  function open() {
    if (dialog.current?.open) return;
    dialog.current?.showModal();
    input.current?.select();
    void load(query);
  }

  async function load(value: string) {
    const ask = ++asked.current;
    const answer = await quickFindAction(value).catch(() => undefined);
    // An older answer arriving late is ignored.
    if (ask !== asked.current || answer?.status !== "done" || !answer.quick) return;
    const { recent, pages, spaces } = answer.quick;
    const next = {
      recent: recent.map((item) => ({ key: `recent-${item.kind}-${item.id}`, title: item.title, detail: item.kind === "page" ? `Recent, in ${item.spaceName}` : "Recent space", path: item.path })),
      pages: pages.map((item) => ({ key: `page-${item.id}`, title: item.title, detail: `Page in ${item.spaceName}${item.archived ? " (archived)" : ""}`, path: item.path })),
      spaces: spaces.map((item) => ({ key: `space-${item.id}`, title: item.title, detail: `Space${item.archived ? " (archived)" : ""}`, path: item.path })),
    };
    setFound(next);
    setActive(0);
    const total = next.recent.length + next.pages.length + next.spaces.length;
    setStatus(value.trim() === "" ? `${total} recent items` : total === 1 ? "1 result" : `${total} results`);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (!dialog.current?.open) return;
    const timer = setTimeout(() => void load(query), WAIT);
    return () => clearTimeout(timer);
  }, [query]);

  function go(item: Item | undefined) {
    if (!item) return;
    dialog.current?.close();
    router.push(item.path);
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-control bg-sidebar px-2.5 text-sm text-muted hover:bg-hover hover:text-fg"
      >
        <SearchIcon aria-hidden size={16} />
        <span className="sr-only md:not-sr-only">Quick find</span>
        <kbd className="hidden rounded border border-line bg-canvas px-1 font-sans text-xs sm:inline">
          <span className="sr-only">(</span>Ctrl+K<span className="sr-only">)</span>
        </kbd>
      </button>
      <dialog
        ref={dialog}
        aria-label="Quick find"
        className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl border border-line p-0 shadow-2xl"
      >
        <div className="p-4">
        <label className="block text-sm font-medium">
          Find a page or space
          <input
            autoComplete="off"
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
            value={query}
            maxLength={200}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((index) => Math.min(index + 1, items.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((index) => Math.max(index - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                go(items[active]);
              }
            }}
            className="mt-1 block w-full rounded-md border border-control px-3 py-2 text-base font-normal"
          />
        </label>
        <p role="status" className="mt-2 text-sm text-muted">
          {status}
        </p>
        <ul id={listId} role="listbox" aria-label="Results" className="mt-2 max-h-[50vh] overflow-auto">
          {items.map((item, index) => (
            <li
              key={item.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault();
                go(item);
              }}
              className={`cursor-pointer rounded-md px-3 py-2 ${index === active ? "bg-accent-soft" : "hover:bg-hover"}`}
            >
              <span className="block font-medium">{item.title}</span>
              <span className="block text-sm text-muted">{item.detail}</span>
            </li>
          ))}
        </ul>
        <form autoComplete="off" method="dialog" className="mt-3 flex justify-end">
          <button className={buttonClass("secondary")}>Close</button>
        </form>
        </div>
      </dialog>
    </>
  );
}
