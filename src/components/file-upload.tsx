"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { sendFile } from "./upload-request";

/** Adds files to a page's list. A name already there becomes a new version. */
export function FileUpload({ pageId, maxMegabytes }: { pageId: string; maxMegabytes: number }) {
  const router = useRouter();
  const [progress, setProgress] = useState<string>();
  const [failures, setFailures] = useState<string[]>([]);
  const [added, setAdded] = useState(0);

  async function send(chosen: File[]) {
    setFailures([]);
    setAdded(0);
    const failed: string[] = [];
    let done = 0;
    for (const file of chosen) {
      try {
        await sendFile({
          pageId,
          file,
          place: "list",
          maxMegabytes,
          onProgress: (percent) => setProgress(`Sending ${file.name}, ${percent}%`),
        });
        done += 1;
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : "Not sent."}`);
      }
    }
    setProgress(undefined);
    setFailures(failed);
    setAdded(done);
    router.refresh();
  }

  return (
    <div className="my-3">
      <label className="block">
        Add files
        <input
          type="file"
          multiple
          disabled={progress !== undefined}
          onChange={(event) => {
            const chosen = [...(event.target.files ?? [])];
            event.target.value = "";
            if (chosen.length > 0) void send(chosen);
          }}
          className="mt-1 block border p-2"
        />
      </label>
      <p>
        Up to {maxMegabytes} MB each. Everyone who can view the page sees them at once. Photos may
        hold the place they were taken.
      </p>
      <div aria-live="polite">
        {progress && <p role="status">{progress}</p>}
        {added > 0 && <p role="status">{added === 1 ? "1 file added." : `${added} files added.`}</p>}
        {failures.map((failure) => (
          <p key={failure} role="alert">
            {failure}
          </p>
        ))}
      </div>
    </div>
  );
}
