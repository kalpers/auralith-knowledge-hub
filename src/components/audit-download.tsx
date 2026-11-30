"use client";

import { useState } from "react";

import { buttonClass } from "./fields";

/**
 * Downloads the audit log as CSV (Phase 17 D4). Sent with fetch rather than a plain form: with
 * Referrer-Policy no-referrer, browsers send a form's POST with "Origin: null", which the server's
 * same-origin check refuses.
 */
export function AuditDownload({ fields }: { fields: Record<string, string> }) {
  const [state, setState] = useState<"idle" | "working" | "failed">("idle");

  async function download() {
    setState("working");
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) if (value) body.set(name, value);
    const response = await fetch("/api/audit/export", { method: "POST", body }).catch(() => undefined);
    if (!response?.ok) {
      setState("failed");
      return;
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "audit-log.csv";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    setState("idle");
  }

  return (
    <div className="mt-3">
      <button type="button" className={buttonClass("secondary")} onClick={download} disabled={state === "working"}>
        Download as CSV
      </button>{" "}
      <span className="text-sm text-muted">Up to 10,000 events with these filters. The download is recorded here.</span>
      <p role="alert" className="text-sm text-danger">
        {state === "failed" ? "The download didn't work. Try again in a moment." : ""}
      </p>
    </div>
  );
}
