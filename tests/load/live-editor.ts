import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";

import { CONTENT_FIELD } from "../../src/modules/collaboration/live-protocol";
import { SCHEMA_VERSION } from "../../src/modules/pages/content";
import type { HttpPerson } from "./http-person";
import { StepError } from "./stats";

/**
 * Words typed on one page, and who has seen each, so the time for a change to reach every other
 * editor can be measured (Phase 18 D7 b).
 */
export class LiveRoom {
  private readonly sent = new Map<string, { at: number; from: number; waiting: Set<number> }>();
  readonly editors = new Set<number>();
  readonly delays: number[] = [];
  late = 0;

  constructor(
    readonly name: string,
    private readonly onReached: (ms: number) => void,
  ) {}

  typed(word: string, from: number): void {
    const waiting = new Set([...this.editors].filter((editor) => editor !== from));
    if (waiting.size > 0) this.sent.set(word, { at: performance.now(), from, waiting });
  }

  seen(word: string, by: number): void {
    const entry = this.sent.get(word);
    if (!entry || !entry.waiting.delete(by) || entry.waiting.size > 0) return;
    this.sent.delete(word);
    const ms = performance.now() - entry.at;
    this.delays.push(ms);
    this.onReached(ms);
  }

  /** Someone left: nothing more is waited for from them or by them. */
  leave(editor: number): void {
    this.editors.delete(editor);
    for (const [word, entry] of this.sent) {
      entry.waiting.delete(editor);
      if (entry.from === editor || entry.waiting.size === 0) this.sent.delete(word);
    }
  }

  /** Words not seen by everyone within `ms`. */
  overdue(ms: number): number {
    const now = performance.now();
    return [...this.sent.values()].filter((entry) => now - entry.at > ms).length;
  }
}

const KEEP = 20;

/**
 * A live editor through the real protocol (D2): a token from the web process for each
 * connection, then Yjs over the collaboration process's WebSocket, as the browser does.
 */
export class LiveEditor {
  readonly provider: HocuspocusProvider;
  private readonly mine: Y.XmlElement[] = [];
  private sequence = 0;
  /** Every word this editor sent, newest last. */
  readonly words: string[] = [];
  disconnectedAt: number | undefined;
  refusals = 0;

  private constructor(
    readonly person: number,
    readonly room: LiveRoom,
    collabUrl: string,
    origin: string,
    documentName: string,
    token: () => Promise<string>,
  ) {
    const Socket = class extends WebSocket {
      constructor(url: string) {
        super(url, { headers: { origin } } as unknown as string[]);
      }
    };
    this.provider = new HocuspocusProvider({
      url: collabUrl,
      name: documentName,
      token,
      document: new Y.Doc(),
      WebSocketPolyfill: Socket,
      onAuthenticationFailed: () => {
        this.refusals += 1;
      },
      onDisconnect: () => {
        this.disconnectedAt ??= performance.now();
      },
    } as ConstructorParameters<typeof HocuspocusProvider>[0]);
    this.body.observe((event) => {
      if (event.transaction.local) return;
      for (const item of event.changes.added) {
        for (const content of item.content.getContent()) {
          if (content instanceof Y.XmlElement) {
            for (const word of content.toString().match(/zq\d+n\d+/g) ?? []) room.seen(word, person);
          }
        }
      }
    });
  }

  static async open(person: HttpPerson, index: number, room: LiveRoom, pageId: string, collabUrl: string) {
    const ask = () => person.postJson<{ token: string; documentName: string }>("/api/collaboration/token", { pageId, schemaVersion: SCHEMA_VERSION });
    const { documentName, token } = await ask();
    let first: string | undefined = token;
    const holder: { editor?: LiveEditor } = {};
    // On reconnecting, a new token. Once access is gone the web process refuses it, and the
    // collaboration process then refuses the connection.
    const editor = new LiveEditor(index, room, collabUrl, person.baseUrl, documentName, async () => {
      const value = first;
      first = undefined;
      if (value) return value;
      try {
        return (await ask()).token;
      } catch {
        if (holder.editor) holder.editor.refusals += 1;
        return "refused";
      }
    });
    holder.editor = editor;
    await editor.synced();
    room.editors.add(index);
    return editor;
  }

  get body(): Y.XmlFragment {
    return this.provider.document.getXmlFragment(CONTENT_FIELD);
  }

  async synced(timeoutMs = 15_000): Promise<void> {
    const started = performance.now();
    while (!this.provider.isSynced) {
      if (performance.now() - started > timeoutMs) throw new StepError("not-synced");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** Adds a paragraph of a few words, keeping at most 20 of their own, and moves their cursor. */
  type(filler: string): string {
    this.sequence += 1;
    const word = `zq${this.person}n${this.sequence}`;
    const paragraph = new Y.XmlElement("paragraph");
    const text = new Y.XmlText(`${word} ${filler}`);
    paragraph.insert(0, [text]);
    this.provider.document.transact(() => {
      this.body.insert(this.body.length, [paragraph]);
      this.mine.push(paragraph);
      if (this.mine.length > KEEP) {
        const oldest = this.mine.shift()!;
        const at = this.body.toArray().indexOf(oldest);
        if (at >= 0) this.body.delete(at, 1);
      }
    });
    this.words.push(word);
    this.room.typed(word, this.person);
    const position = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, 0));
    this.provider.awareness?.setLocalStateField("cursor", { anchor: position, head: position });
    return word;
  }

  /** The words of their own still in the document. */
  kept(): string[] {
    return this.words.slice(-KEEP);
  }

  get json(): string {
    return this.body.toString();
  }

  close(): void {
    this.provider.destroy();
  }
}
