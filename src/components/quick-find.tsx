"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { quickFindAction } from "@/app/search/actions";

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
      <button type="button" onClick={open} className="border px-3 py-1">
        Quick find <kbd className="text-sm">(Ctrl+K)</kbd>
      </button>
      <dialog ref={dialog} aria-label="Quick find" className="m-auto w-full max-w-lg border p-4 backdrop:bg-black/30">
        <label className="block">
          Find a page or space
          <input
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
            className="mt-1 block w-full border p-2"
          />
        </label>
        <p role="status" className="mt-2 text-sm">
          {status}
        </p>
        <ul id={listId} role="listbox" aria-label="Results" className="mt-2">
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
              className={`cursor-pointer p-2 ${index === active ? "bg-gray-200" : ""}`}
            >
              <span className="block">{item.title}</span>
              <span className="block text-sm">{item.detail}</span>
            </li>
          ))}
        </ul>
        <form method="dialog" className="mt-3">
          <button className="border px-3 py-1">Close</button>
        </form>
      </dialog>
    </>
  );
}
