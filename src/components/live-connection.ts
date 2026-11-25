"use client";

import { HocuspocusProvider } from "@hocuspocus/provider";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  STORE_REQUEST,
  type LiveEditor,
  type LiveMessage,
} from "@/modules/collaboration/live-protocol";
import { SCHEMA_VERSION } from "@/modules/pages/schema-version";

/** Why editing stopped for good. The words never say more than a missing page would. */
export type StopReason = "refused" | "replaced" | "outdated" | "full" | "signed-out";

export type LiveState = {
  provider: HocuspocusProvider | undefined;
  /** The document has arrived, so it may be shown. Stays true while reconnecting. */
  ready: boolean;
  connected: boolean;
  /** The collaboration process has everything typed here. */
  received: boolean;
  stored: boolean;
  valid: boolean;
  stopped: StopReason | undefined;
  you: LiveEditor | undefined;
  others: LiveEditor[];
};

const START: LiveState = {
  provider: undefined,
  ready: false,
  connected: false,
  received: true,
  stored: true,
  valid: true,
  stopped: undefined,
  you: undefined,
  others: [],
};

const RETRY_MS = 2_000;
const MAX_REFUSALS = 5;
const RECEIVE_MS = 15_000;

/** Connects to a page's live draft, and reconnects until editing is refused. */
export function useLiveDraft(options: { url: string; pageId: string; documentName: string }) {
  const { url, pageId, documentName } = options;
  const [state, setState] = useState<LiveState>(START);
  const providerRef = useRef<HocuspocusProvider | undefined>(undefined);
  const waiting = useRef(new Map<string, () => void>());

  useEffect(() => {
    let ended = false;
    let refusals = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const update = (change: Partial<LiveState>) => {
      if (!ended) setState((before) => ({ ...before, ...change }));
    };
    const stop = (reason: StopReason) => {
      update({ stopped: reason, connected: false, others: [] });
      clearTimeout(retry);
      ended = true;
      provider.disconnect();
    };
    const tryAgain = () => {
      provider.disconnect();
      clearTimeout(retry);
      if (!ended) retry = setTimeout(() => void provider.connect(), RETRY_MS);
    };

    async function getToken(): Promise<string> {
      const response = await fetch("/api/collaboration/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageId, schemaVersion: SCHEMA_VERSION }),
      });
      if (response.ok) {
        const answer = (await response.json()) as { token: string; documentName: string };
        if (answer.documentName !== documentName) stop("replaced");
        return answer.token;
      }
      if (response.status === 401) stop("signed-out");
      else if (response.status === 409) stop("outdated");
      else if (response.status < 500) stop("refused");
      throw new Error("No token");
    }

    const provider = new HocuspocusProvider({
      url,
      name: documentName,
      token: getToken,
      onSynced: ({ state: synced }) => {
        if (!synced) return;
        refusals = 0;
        update({ ready: true, connected: true });
      },
      onStatus: ({ status }) => {
        if (status === "disconnected") update({ connected: false, others: [] });
      },
      onAuthenticationFailed: ({ reason }) => {
        if (ended) return;
        // Otherwise the token couldn't be fetched, which says nothing about access.
        if (reason === "permission-denied") refusals += 1;
        if (refusals >= MAX_REFUSALS) stop("refused");
        else tryAgain();
      },
      onUnsyncedChanges: ({ number }) => update({ received: number === 0 }),
      onAwarenessChange: ({ states }) => {
        const others = new Map<string, LiveEditor>();
        for (const { clientId, user } of states as { clientId: number; user?: LiveEditor }[]) {
          if (user?.id && clientId !== provider.document.clientID) others.set(user.id, user);
        }
        update({ others: [...others.values()] });
      },
      onStateless: ({ payload }) => {
        const message = JSON.parse(payload) as LiveMessage;
        switch (message.type) {
          case "you":
            update({ you: message.editor });
            break;
          case "received":
            waiting.current.get(message.request)?.();
            break;
          case "stored":
            update({ stored: true, valid: message.valid });
            break;
          case "not-stored":
            update({ stored: false });
            break;
          case "full":
            stop("full");
            break;
        }
      },
    });
    providerRef.current = provider;
    update({ ...START, provider });

    return () => {
      ended = true;
      clearTimeout(retry);
      providerRef.current = undefined;
      provider.destroy();
      provider.document.destroy();
    };
  }, [url, pageId, documentName]);

  /** Waits until the collaboration process has received, and stored if asked, everything typed. */
  const sendAll = useCallback(async (store = false): Promise<boolean> => {
    const provider = providerRef.current;
    if (!provider?.isSynced) return false;
    const request = `${store ? STORE_REQUEST : ""}${provider.document.clientID}.${performance.now()}`;
    return new Promise((resolve) => {
      const finish = (done: boolean) => {
        clearTimeout(timer);
        waiting.current.delete(request);
        resolve(done);
      };
      const timer = setTimeout(() => finish(false), RECEIVE_MS);
      waiting.current.set(request, () => finish(true));
      provider.sendStateless(request);
    });
  }, []);

  return { ...state, sendAll };
}
