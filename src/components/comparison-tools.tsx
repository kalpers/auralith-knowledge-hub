"use client";

import { useRef, useState, type ReactNode } from "react";

import { Button } from "./fields";

/** Goes from change to change, and hides what is the same. */
export function ComparisonTools({ children }: { children: ReactNode }) {
  const area = useRef<HTMLElement>(null);
  const [only, setOnly] = useState(false);
  const [place, setPlace] = useState("");

  function go(step: 1 | -1) {
    const changes = [...(area.current?.querySelectorAll<HTMLElement>("[data-change]") ?? [])];
    if (changes.length === 0) {
      setPlace("There are no changes.");
      return;
    }
    const at = changes.findIndex((change) => change.hasAttribute("data-here"));
    const next =
      at === -1 && step === -1
        ? changes.length - 1
        : (at + step + changes.length) % changes.length;
    if (at !== -1) changes[at].removeAttribute("data-here");
    changes[next].setAttribute("data-here", "");
    changes[next].scrollIntoView({ block: "center" });
    changes[next].focus({ preventScroll: true });
    setPlace(`Change ${next + 1} of ${changes.length}`);
  }

  return (
    <>
      <div role="group" aria-label="Changes" className="comparison-tools">
        <Button type="button" onClick={() => go(-1)}>
          Previous change
        </Button>
        <Button type="button" onClick={() => go(1)}>
          Next change
        </Button>
        <label>
          <input
            type="checkbox"
            checked={only}
            onChange={(event) => setOnly(event.target.checked)}
          />{" "}
          Show changes only
        </label>
        <span role="status">{place}</span>
      </div>
      <article
        ref={area}
        aria-label="Comparison"
        className="page-content comparison"
        data-only={only}
      >
        {children}
      </article>
    </>
  );
}
