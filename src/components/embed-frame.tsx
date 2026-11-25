"use client";

import { useState } from "react";

import type { Player } from "@/modules/organization/embed-rules";

/** Nothing loads from the other site until the reader asks for it. */
export function EmbedFrame({ url, player }: { url: string; player: Player | undefined }) {
  const [shown, setShown] = useState(false);
  if (!player) {
    return (
      <p className="my-2">
        <a href={url} rel="noopener noreferrer nofollow" className="underline">
          {url}
        </a>
      </p>
    );
  }
  if (!shown) {
    return (
      <p className="my-2 border p-4">
        <button type="button" className="border px-2 py-1" onClick={() => setShown(true)}>
          Show content from {player.site}
        </button>
      </p>
    );
  }
  return (
    <iframe
      src={player.src}
      title={`Content from ${player.site}`}
      // It keeps its own origin, which is never this site's, and can't open or move this page.
      sandbox="allow-scripts allow-same-origin allow-presentation"
      referrerPolicy="no-referrer"
      allow="fullscreen"
      className="my-2 aspect-video w-full border"
    />
  );
}
