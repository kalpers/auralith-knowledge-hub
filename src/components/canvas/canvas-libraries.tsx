"use client";

import { useEffect, useMemo, useState } from "react";

import { findDrawingIconsAction, palettePacksAction } from "@/app/drawing-icons/actions";
import type { FoundIcon, PalettePack } from "@/modules/drawing-icons/drawing-icons";
import { drawShape } from "@/modules/pages/canvas-drawing";

import { ShapeFigure } from "../canvas-picture";
import { useUploadedIcons } from "./drawing-icon-store";
import { LIBRARIES, uploadedItem, type PaletteItem } from "./canvas-starters";

// The palette's libraries (Phase 22 D13): one search box over the built-in cloud services and the
// organization's uploaded packs, then a section for each, opened when wanted.

/** Built-in services shown at once for a search, before "Show more". */
const SHOWN = 60;

const matches = (words: string[], text: string) => {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
};

function ItemPicture({ item }: { item: PaletteItem }) {
  const icons = useUploadedIcons(item.iconId ? [item.iconId] : []);
  const drawn = drawShape({
    type: "canvasShape",
    attrs: { id: "p", kind: "icon", service: item.service, iconId: item.iconId, x: 0, y: 0, width: 40, height: 40 },
  });
  return (
    <svg className="canvas-picture" width={40} height={26} viewBox="0 0 40 26" aria-hidden>
      <ShapeFigure shape={{ ...drawn, tag: undefined }} icons={icons} prefix="pal-" />
    </svg>
  );
}

/**
 * Each item with its picture and name. Inside a library or pack the name alone is enough; found
 * items, which may come from anywhere, show their library or pack too.
 */
function Items({ items, onAdd, full = false }: { items: PaletteItem[]; onAdd: (item: PaletteItem) => void; full?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="canvas-palette-item"
          aria-label={`Add ${item.label}`}
          title={item.label}
          onClick={() => onAdd(item)}
        >
          <ItemPicture item={item} />
          <span className="canvas-palette-name">{full ? item.label : item.text}</span>
        </button>
      ))}
    </div>
  );
}

const asItem = (icon: FoundIcon): PaletteItem => ({
  ...uploadedItem(icon),
  label: `${icon.category ? `${icon.category} / ` : ""}${icon.name} (${icon.packName})`,
});

/** Icons of uploaded packs, a page at a time, for a search or one pack. */
function useFound(query: string, packId: string | undefined, enabled: boolean) {
  const [found, setFound] = useState<{ icons: FoundIcon[]; more: boolean; failed?: boolean }>({ icons: [], more: false });
  // A new search starts from the top again.
  const key = `${packId ?? ""}\n${query}`;
  const [page, setPage] = useState({ key, offset: 0 });
  const offset = page.key === key ? page.offset : 0;
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await findDrawingIconsAction({ packId, query, offset }).catch(() => undefined);
      if (!current) return;
      if (result?.status !== "done") return setFound((before) => ({ ...before, failed: true }));
      setFound((before) => ({
        icons: offset === 0 ? (result.found ?? []) : [...before.icons, ...(result.found ?? [])],
        more: Boolean(result.more),
      }));
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, packId, offset, enabled]);
  return { ...found, showMore: () => setPage({ key, offset: found.icons.length }) };
}

function PackSection({ pack, onAdd }: { pack: PalettePack; onAdd: (item: PaletteItem) => void }) {
  const [open, setOpen] = useState(false);
  const found = useFound("", pack.id, open);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-6 py-1 text-sm">
        {pack.name} ({pack.icons})
      </summary>
      {open && (
        <>
          <Items items={found.icons.map(asItem)} onAdd={onAdd} />
          {found.failed && <p role="alert" className="text-sm">The icons couldn&apos;t be loaded.</p>}
          {found.more && (
            <button type="button" className="text-link text-sm" onClick={found.showMore}>
              Show more
            </button>
          )}
        </>
      )}
    </details>
  );
}

export function LibraryPalette({ onAdd }: { onAdd: (item: PaletteItem) => void }) {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(SHOWN);
  const [packs, setPacks] = useState<PalettePack[]>([]);
  useEffect(() => {
    let current = true;
    void palettePacksAction()
      .catch(() => undefined)
      .then((result) => {
        if (current && result?.status === "done") setPacks(result.iconPacks ?? []);
      });
    return () => {
      current = false;
    };
  }, []);

  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const builtIn = useMemo(
    () => (words.length === 0 ? [] : LIBRARIES.flatMap((library) => library.items).filter((item) => matches(words, item.label))),
    [words],
  );
  const uploaded = useFound(query.trim(), undefined, words.length > 0 && packs.length > 0);

  return (
    <section aria-label="Libraries">
      <h3 className="mt-3 text-sm font-semibold">Libraries</h3>
      <label className="mt-1 flex flex-col gap-1 text-sm">
        Find a service or icon
        <input
          type="search"
          autoComplete="off"
          value={query}
          maxLength={100}
          onChange={(event) => {
            setQuery(event.target.value);
            setShown(SHOWN);
          }}
          className="rounded-md border border-control bg-canvas px-2 py-1"
        />
      </label>
      {words.length > 0 ? (
        <div role="region" aria-label="Found" aria-live="polite">
          <Items items={[...builtIn.slice(0, shown), ...uploaded.icons.map(asItem)]} onAdd={onAdd} full />
          {builtIn.length === 0 && uploaded.icons.length === 0 && <p className="text-sm text-muted">Nothing found.</p>}
          {(builtIn.length > shown || uploaded.more) && (
            <button
              type="button"
              className="text-link text-sm"
              onClick={() => {
                setShown(shown + SHOWN);
                if (uploaded.more) uploaded.showMore();
              }}
            >
              Show more
            </button>
          )}
        </div>
      ) : (
        <>
          {LIBRARIES.map((library) => (
            <details key={library.vendor}>
              <summary className="min-h-6 py-1 text-sm">
                <span className="vendor-swatch" data-vendor={library.vendor} aria-hidden />
                {library.name}
              </summary>
              <Items items={library.items} onAdd={onAdd} />
            </details>
          ))}
          {packs.map((pack) => (
            <PackSection key={pack.id} pack={pack} onAdd={onAdd} />
          ))}
        </>
      )}
      <p className="mt-2 text-xs text-muted">
        Service names are trademarks of their owners. The built-in icons are our own; uploaded packs are your
        organization&apos;s.
      </p>
    </section>
  );
}
