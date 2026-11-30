"use client";

import { useState } from "react";

import { findAuthorsAction } from "@/app/search/actions";

/** Chooses one author for the search filter. Only people whose work the searcher can see are found. */
export function AuthorPicker({ chosen }: { chosen: { id: string; name: string } | null }) {
  const [author, setAuthor] = useState(chosen);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ id: string; name: string }[]>();

  async function find() {
    const answer = await findAuthorsAction(query).catch(() => undefined);
    setFound(answer?.status === "done" ? (answer.people ?? []) : []);
  }

  return (
    <fieldset className="rounded-lg border border-line p-4">
      <legend>Author</legend>
      <input type="hidden" name="author" value={author?.id ?? ""} />
      {author ? (
        <p>
          {author.name}{" "}
          <button type="button" className="text-link" onClick={() => setAuthor(null)}>
            Any author
          </button>
        </p>
      ) : (
        <>
          <label className="block">
            Find a person by name
            <input
              autoComplete="off"
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void find();
                }
              }}
              className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
            />
          </label>
          <button type="button" className="mt-2 inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-control bg-canvas px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-50" onClick={() => void find()}>
            Find author
          </button>
          {found && (
            <ul aria-label="Authors found" aria-live="polite">
              {found.length === 0 && <li>Nobody found.</li>}
              {found.map((person) => (
                <li key={person.id}>
                  <button type="button" className="text-link" onClick={() => setAuthor(person)}>
                    {person.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </fieldset>
  );
}
