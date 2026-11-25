"use client";

import { useEffect, useState } from "react";

let drawn = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Draws in Mermaid's strict mode. The result is used only as an image, which can't run scripts. */
async function draw(code: string): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    // Authors can't change these from a diagram.
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "suppressErrorRendering",
      "htmlLabels",
      "flowchart",
      "themeCSS",
      "fontFamily",
      "dompurifyConfig",
    ],
  });
  drawn += 1;
  const { svg } = await mermaid.render(`diagram-${drawn}`, code);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** A diagram that can't be drawn shows its text. */
export function Diagram({ code, description }: { code: string; description: string }) {
  const [result, setResult] = useState<{ code: string; image?: string; failed?: true }>();
  useEffect(() => {
    let left = false;
    // Mermaid can draw only one at a time.
    const work = queue.then(() => draw(code));
    queue = work.catch(() => {});
    work.then(
      (image) => {
        if (!left) setResult({ code, image });
      },
      () => {
        if (!left) setResult({ code, failed: true });
      },
    );
    return () => {
      left = true;
    };
  }, [code]);

  const current = result?.code === code ? result : undefined;
  return (
    <figure className="my-2">
      {current?.image ? (
        // eslint-disable-next-line @next/next/no-img-element -- drawn here, never fetched
        <img src={current.image} alt={description || "Diagram"} className="max-w-full" />
      ) : (
        <>
          {current?.failed && <p>This diagram can&apos;t be drawn. Its text:</p>}
          <pre className="code-block" tabIndex={0} aria-label="Diagram text">
            {code}
          </pre>
        </>
      )}
    </figure>
  );
}
