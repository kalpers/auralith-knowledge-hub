"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const MAX_MEGABYTES = 2;

/** Sends a new profile photo: PNG, JPEG or WebP, up to 2 MB (D17). */
export function PhotoUpload() {
  const router = useRouter();
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();
  const [sending, setSending] = useState(false);

  async function send(file: File) {
    setMessage(undefined);
    if (file.size > MAX_MEGABYTES * 1024 * 1024) {
      setMessage({ text: `It is larger than ${MAX_MEGABYTES} MB.`, failed: true });
      return;
    }
    setSending(true);
    try {
      const response = await fetch("/api/account/photo", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      const answer = (await response.json().catch(() => ({}))) as { error?: { code: string; message: string } };
      if (response.ok) {
        setMessage({ text: "Photo saved.", failed: false });
        router.refresh();
      } else if (answer.error?.code === "validation_failed") {
        setMessage({ text: "Use a PNG, JPEG or WebP image.", failed: true });
      } else {
        setMessage({ text: answer.error?.message ?? "The photo couldn't be sent. Try again.", failed: true });
      }
    } catch {
      setMessage({ text: "The photo couldn't be sent. Try again.", failed: true });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="my-3">
      <label className="block">
        New photo (PNG, JPEG or WebP, up to {MAX_MEGABYTES} MB)
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={sending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void send(file);
          }}
          className="mt-1 block rounded-md border border-control bg-canvas px-3 py-2"
        />
      </label>
      <p>Everyone who can sign in can see it. Photos may hold the place they were taken.</p>
      <div aria-live="polite">
        {message && <p role={message.failed ? "alert" : "status"}>{message.text}</p>}
      </div>
    </div>
  );
}
