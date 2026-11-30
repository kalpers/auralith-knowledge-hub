"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import {
  previewRestoreAction,
  restoreVersionAction,
} from "@/app/spaces/[spaceId]/pages/version-actions";

import { Button } from "./fields";
import { newRequestKey } from "./request-key";

type Losing = { people: { id: string; name: string }[]; embeds: number; files: number };

/** Asks what restoring would put aside, then restores. */
export function RestoreVersion({ pageId, number }: { pageId: string; number: number }) {
  const router = useRouter();
  const key = useRef("");
  const [note, setNote] = useState("");
  const [losing, setLosing] = useState<Losing>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<string | undefined>) {
    setBusy(true);
    setMessage("");
    setMessage((await work().catch(() => "Something went wrong.")) ?? "");
    setBusy(false);
  }

  const ask = () =>
    run(async () => {
      setLosing(undefined);
      const result = await previewRestoreAction({ pageId, number });
      if (result.status !== "done") return result.status === "failed" ? result.message : undefined;
      setLosing({ people: result.people ?? [], embeds: 0, files: 0, ...result.lost });
    });

  const restore = () =>
    run(async () => {
      key.current ||= newRequestKey();
      const result = await restoreVersionAction({
        pageId,
        number,
        note,
        confirmedUserIds: losing?.people.map(({ id }) => id) ?? [],
        key: key.current,
      });
      // An answer arrived, so the next try is a new request.
      key.current = "";
      if (result.status === "failed") {
        setLosing(undefined);
        return result.message;
      }
      if (result.status === "done" && result.path) router.push(result.path);
    });

  return (
    <section aria-label="Restore" className="my-4">
      {!losing && (
        <Button type="button" disabled={busy} onClick={() => void ask()}>
          Restore this version
        </Button>
      )}
      {losing && (
        <div role="group" aria-label="Confirm restoring" className="rounded-lg border-l-4 border-warning bg-warning-soft p-4">
          <p>Version {number} will be published again as a new version. The title stays the same.</p>
          {losing.people.length > 0 && (
            <p>
              The page has unpublished changes by{" "}
              {losing.people.map(({ name }) => name).join(", ")}. They will leave the draft, and can
              be recovered for 30 days under Discarded drafts.
            </p>
          )}
          {losing.embeds > 0 && (
            <p>Embeds from sites that aren&apos;t allowed now become links: {losing.embeds}.</p>
          )}
          {losing.files > 0 && <p>Files that are no longer available: {losing.files}.</p>}
          <label className="my-2 block">
            What changed (optional)
            <input
              autoComplete="off"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
              className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
            />
          </label>
          <p className="flex gap-2">
            <Button type="button" disabled={busy} onClick={() => void restore()}>
              Restore
            </Button>
            <Button type="button" disabled={busy} onClick={() => setLosing(undefined)}>
              Cancel
            </Button>
          </p>
        </div>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
