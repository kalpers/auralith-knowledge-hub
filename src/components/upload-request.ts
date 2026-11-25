import type { ShownFile } from "@/modules/files/file-views";

const FAILED = "The file couldn't be sent. Try again.";

/** Sends one file. Rejects with a message to show. */
export function sendFile(options: {
  pageId: string;
  file: File;
  place: "editor" | "list";
  unnamed?: boolean;
  maxMegabytes: number;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<ShownFile> {
  const { pageId, file, place, unnamed, maxMegabytes, onProgress, signal } = options;
  return new Promise((resolve, reject) => {
    if (file.size > maxMegabytes * 1024 * 1024) {
      reject(new Error(`It is larger than ${maxMegabytes} MB.`));
      return;
    }
    const query = new URLSearchParams({ name: file.name || "file", place });
    if (unnamed) query.set("unnamed", "1");
    // Unlike fetch, this says how much was sent.
    const request = new XMLHttpRequest();
    request.open("POST", `/api/pages/${pageId}/files?${query.toString()}`);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = ({ loaded, total }) =>
      onProgress(total > 0 ? Math.round((loaded / total) * 100) : 0);
    request.onload = () => {
      let answer: { file?: ShownFile; error?: { code: string; message: string } } = {};
      try {
        answer = JSON.parse(request.responseText) as typeof answer;
      } catch {
        // Not from this app.
      }
      if (answer.file) resolve(answer.file);
      else if (answer.error?.code === "validation_failed") {
        reject(new Error("Use a name of up to 200 characters, without slashes."));
      } else reject(new Error(answer.error?.message ?? FAILED));
    };
    request.onerror = () => reject(new Error(FAILED));
    request.onabort = () => reject(new Error("Canceled."));
    signal?.addEventListener("abort", () => request.abort());
    request.send(file);
  });
}
