import { FileText, Folder } from "lucide-react";
import Link from "next/link";

import { Empty } from "./fields";

import type { ListedItem } from "@/modules/search/personal-lists";

/** Favorites or recent items. */
export function ItemList({ label, items, empty }: { label: string; items: ListedItem[]; empty: string }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul aria-label={label} className="divide-y divide-line rounded-lg border border-line">
      {items.map((item) => (
        <li key={`${item.kind}-${item.id}`} className="flex items-center gap-3 px-4 py-2.5">
          {item.kind === "page" ? (
            <FileText aria-hidden size={16} className="shrink-0 text-muted" />
          ) : (
            <Folder aria-hidden size={16} className="shrink-0 text-muted" />
          )}
          <Link href={item.path} className="min-w-0 flex-1 truncate font-medium hover:underline">
            {item.title}
          </Link>{" "}
          <span className="shrink-0 text-sm text-muted">{item.kind === "page" ? `Page in ${item.spaceName}` : "Space"}</span>
        </li>
      ))}
    </ul>
  );
}
