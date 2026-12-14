"use client";

import { useEffect, useState } from "react";

let drawn = 0;
let queue: Promise<unknown> = Promise.resolve();

type Mode = "light" | "dark";

/** Which mode the page shows now: the person's choice, or the device's (Phase 16, D2, D14). */
function currentMode(): Mode {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "dark" || chosen === "light") return chosen;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Follows the mode as the person or the device changes it. */
export function useMode(): Mode | undefined {
  const [mode, setMode] = useState<Mode>();
  useEffect(() => {
    const update = () => setMode(currentMode());
    update();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      media.removeEventListener("change", update);
      observer.disconnect();
    };
  }, []);
  return mode;
}

/** Draws in Mermaid's strict mode. The result is used only as an image, which can't run scripts. */
async function draw(code: string, mode: Mode): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    theme: mode === "dark" ? "dark" : "default",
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
      "theme",
      "themeVariables",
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
  const mode = useMode();
  const [result, setResult] = useState<{ code: string; mode?: Mode; image?: string; failed?: true }>();
  useEffect(() => {
    if (!mode) return;
    let left = false;
    // Mermaid can draw only one at a time.
    const work = queue.then(() => draw(code, mode));
    queue = work.catch(() => {});
    work.then(
      (image) => {
        if (!left) setResult({ code, mode, image });
      },
      () => {
        if (!left) setResult({ code, mode, failed: true });
      },
    );
    return () => {
      left = true;
    };
  }, [code, mode]);

  // The drawing in the other mode stays until the new one is ready.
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
