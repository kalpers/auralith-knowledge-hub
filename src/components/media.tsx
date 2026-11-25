import { previewOf } from "@/modules/files/file-rules";
import { fileUrl, sizeText, type FileView } from "@/modules/files/file-views";
import type { MediaAttrs } from "@/modules/pages/content";

import { FilePreview } from "./file-preview";

/** A file in a page. What it is comes from the file itself, never from the page's content. */
export function Media({ attrs, file }: { attrs: MediaAttrs; file: FileView | undefined }) {
  return (
    <figure
      data-media=""
      data-align={attrs.align}
      style={attrs.width === undefined ? undefined : { width: `${attrs.width}%` }}
    >
      <MediaBody attrs={attrs} file={file} />
      {attrs.caption && <figcaption>{attrs.caption}</figcaption>}
    </figure>
  );
}

function MediaBody({ attrs, file }: { attrs: MediaAttrs; file: FileView | undefined }) {
  if (!file) return <p>This file was deleted.</p>;
  if (file.state === "trashed") return <p>This file is not available.</p>;
  const kind = previewOf(file.kind);
  if (attrs.shown === "image" && kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- authorized by the server each time
      <img
        src={fileUrl(file)}
        alt={attrs.alt ?? ""}
        loading="lazy"
        width={file.width ?? undefined}
        height={file.height ?? undefined}
      />
    );
  }
  if (attrs.shown === "video" && kind === "video") {
    return (
      <video
        src={fileUrl(file)}
        controls
        preload="metadata"
        aria-label={attrs.alt || attrs.caption || file.name}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border p-2">
      <a href={`${fileUrl(file)}?download`} className="break-all underline">
        {file.name}
      </a>
      <span>{sizeText(file.size)}</span>
      <FilePreview file={file} />
    </div>
  );
}
