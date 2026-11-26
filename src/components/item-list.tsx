import Link from "next/link";

import type { ListedItem } from "@/modules/search/personal-lists";

/** Favorites or recent items. */
export function ItemList({ label, items, empty }: { label: string; items: ListedItem[]; empty: string }) {
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={`${item.kind}-${item.id}`}>
          <Link href={item.path} className="underline">
            {item.title}
          </Link>{" "}
          <span className="text-sm">{item.kind === "page" ? `Page in ${item.spaceName}` : "Space"}</span>
        </li>
      ))}
    </ul>
  );
}
