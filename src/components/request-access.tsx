"use client";

import { usePathname } from "next/navigation";

import { requestAccessAction } from "@/app/spaces/[spaceId]/pages/actions";

import { ActionForm } from "./action-form";

/** Uses only the address, so it is the same whatever is there. */
export function RequestAccess() {
  const [, , spaceId = "", , encoded = ""] = usePathname().split("/");
  let slug = encoded;
  try {
    slug = decodeURIComponent(encoded);
  } catch {
    // Sent as it is. Nothing will match it.
  }
  return (
    <ActionForm action={requestAccessAction} submit="Request access" hideWhenDone>
      <input type="hidden" name="spaceId" value={spaceId} />
      <input type="hidden" name="slug" value={slug} />
      <label className="block">
        Note (optional)
        <textarea autoComplete="off" name="note" maxLength={500} className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2" />
      </label>
    </ActionForm>
  );
}
