"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import {
  findShareTargetsAction,
  requestAccessForAction,
  sharePageAction,
} from "@/app/notifications/actions";

import { Button } from "./fields";
import { newRequestKey } from "./request-key";

type Target = { type: "person" | "group"; id: string; name: string };
type Result = { withoutAccess: { id: string; name: string }[]; partlyWithoutAccess: string[] };

/** Chooses people and groups, sends the link, and says who can't open the page. */
export function SharePage(props: {
  pageId: string;
  link: string;
  accessPath?: string;
  restrictionsPath?: string;
}) {
  const { pageId } = props;
  const key = useRef("");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Target[]>();
  const [chosen, setChosen] = useState<Target[]>([]);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<Result>();
  const [asked, setAsked] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<string | undefined>) {
    setBusy(true);
    setMessage("");
    setMessage((await work().catch(() => "Something went wrong.")) ?? "");
    setBusy(false);
  }

  const find = () =>
    run(async () => {
      const answer = await findShareTargetsAction({ pageId, query });
      if (answer.status !== "done") return answer.status === "failed" ? answer.message : undefined;
      setFound([
        ...(answer.people ?? []).map((item) => ({ type: "person" as const, ...item })),
        ...(answer.groups ?? []).map((item) => ({ type: "group" as const, ...item })),
      ]);
    });

  const share = () =>
    run(async () => {
      key.current ||= newRequestKey();
      const ids = (type: Target["type"]) =>
        chosen.filter((target) => target.type === type).map(({ id }) => id);
      const answer = await sharePageAction({
        pageId,
        userIds: ids("person"),
        groupIds: ids("group"),
        note,
        key: key.current,
      });
      // An answer arrived, so the next try is a new request.
      key.current = "";
      if (answer.status !== "done") return answer.status === "failed" ? answer.message : undefined;
      setResult(answer.shared);
      setAsked([]);
      setChosen([]);
      setFound(undefined);
      setQuery("");
      setNote("");
      return answer.message;
    });

  const ask = (userId: string) =>
    run(async () => {
      const answer = await requestAccessForAction({ pageId, userId });
      if (answer.status !== "done") return answer.status === "failed" ? answer.message : undefined;
      setAsked((previous) => [...previous, userId]);
    });

  const isChosen = (target: Target) => chosen.some(({ id }) => id === target.id);

  return (
    <div>
      <label className="my-3 block">
        Link to this page
        <input readOnly value={props.link} className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2" />
      </label>
      <form autoComplete="off"
        role="search"
        className="my-3 flex flex-col items-start gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void find();
        }}
      >
        <label className="block w-full">
          Find a person or group by name
          <input
            autoComplete="off"
            required
            value={query}
            minLength={2}
            maxLength={100}
            onChange={(event) => setQuery(event.target.value)}
            className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
          />
        </label>
        <Button disabled={busy}>Find</Button>
      </form>
      {found && (
        <ul aria-label="Found">
          {found.length === 0 && <li>Nobody found.</li>}
          {found.map((target) => (
            <li key={target.id} className="my-1 flex gap-2">
              {target.name}
              {target.type === "group" && " (group)"}
              <Button
                type="button"
                disabled={isChosen(target)}
                aria-label={`Add ${target.name}`}
                onClick={() => setChosen((previous) => [...previous, target])}
              >
                Add
              </Button>
            </li>
          ))}
        </ul>
      )}
      {chosen.length > 0 && (
        <section aria-label="Share with" className="my-4">
          <ul aria-label="Chosen">
            {chosen.map((target) => (
              <li key={target.id} className="my-1 flex gap-2">
                {target.name}
                {target.type === "group" && " (group)"}
                <Button
                  type="button"
                  aria-label={`Remove ${target.name}`}
                  onClick={() =>
                    setChosen((previous) => previous.filter(({ id }) => id !== target.id))
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <label className="my-2 block">
            Note (optional)
            <textarea
              autoComplete="off"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
              className="mt-1 block w-full rounded-md border border-control bg-canvas px-3 py-2"
            />
          </label>
          <Button type="button" disabled={busy} onClick={() => void share()}>
            Share
          </Button>
        </section>
      )}
      <div aria-live="polite">
        {message && <p role="status">{message}</p>}
        {result && result.withoutAccess.length > 0 && (
          <>
            <p>These people can&apos;t open the page, so nothing was sent to them:</p>
            <ul aria-label="Without access">
              {result.withoutAccess.map((person) => (
                <li key={person.id} className="my-1 flex gap-2">
                  {person.name}
                  {asked.includes(person.id) ? (
                    <span>An administrator was asked.</span>
                  ) : props.accessPath ? (
                    <Link
                      href={`${props.accessPath}?find=${encodeURIComponent(person.name)}`}
                      className="text-link"
                    >
                      Give access to this space
                    </Link>
                  ) : (
                    <Button
                      type="button"
                      disabled={busy}
                      aria-label={`Ask an administrator to give ${person.name} access`}
                      onClick={() => void ask(person.id)}
                    >
                      Ask an administrator
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {result && result.partlyWithoutAccess.length > 0 && (
          <p>
            Some members can&apos;t open the page, so nothing was sent to them:{" "}
            {result.partlyWithoutAccess.join(", ")}.
          </p>
        )}
        {result &&
          props.restrictionsPath &&
          result.withoutAccess.length + result.partlyWithoutAccess.length > 0 && (
            <p>
              The page is also restricted.{" "}
              <Link href={props.restrictionsPath} className="text-link">
                Change who can view it
              </Link>
            </p>
          )}
      </div>
    </div>
  );
}
