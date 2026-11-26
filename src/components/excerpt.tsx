import type { ExcerptPart } from "@/modules/search/search-rules";

/** Matched words are marked. Drawn as text, never HTML (D9). */
export function Excerpt({ parts }: { parts: ExcerptPart[] }) {
  return (
    <p className="text-sm">
      {parts.map((part, index) =>
        part.match ? (
          <mark key={index}>{part.text}</mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}
