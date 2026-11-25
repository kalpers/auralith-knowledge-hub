import { fileViewsAction } from "@/app/spaces/[spaceId]/pages/actions";
import { fileKey, type FileReference, type FileView } from "@/modules/files/file-views";

const AT_ONCE = 500;

/** What the files in the text are, asked for in groups and kept while the editor is open. */
export class FileInfos {
  private readonly views = new Map<string, FileView | "missing">();
  private readonly asked = new Set<string>();
  private readonly waiting = new Map<string, FileReference>();
  private readonly listeners = new Set<() => void>();
  private readonly leftOutListeners = new Set<(count: number) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly pageId: string) {}

  listen(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Told when pasted files couldn't be used. */
  listenLeftOut(listener: (count: number) => void): () => void {
    this.leftOutListeners.add(listener);
    return () => void this.leftOutListeners.delete(listener);
  }

  leftOut(count: number): void {
    for (const listener of this.leftOutListeners) listener(count);
  }

  add(view: FileView): void {
    this.asked.add(fileKey(view));
    this.views.set(fileKey(view), view);
    this.changed();
  }

  /** Undefined until it arrives. Missing when it isn't one of this page's files. */
  get(reference: FileReference): FileView | "missing" | undefined {
    const key = fileKey(reference);
    if (!this.asked.has(key)) {
      this.asked.add(key);
      this.waiting.set(key, reference);
      this.timer ??= setTimeout(() => void this.ask(), 50);
    }
    return this.views.get(key);
  }

  /** Asks again, so newer versions added since are known. */
  async load(references: FileReference[]): Promise<void> {
    const result = await fileViewsAction({
      pageId: this.pageId,
      references: references
        .slice(0, AT_ONCE)
        .map(({ fileId, number }) => ({ fileId, number })),
    }).catch(() => undefined);
    if (result?.status !== "done") {
      // Asked for again when next needed.
      for (const reference of references) this.asked.delete(fileKey(reference));
      return;
    }
    for (const reference of references) {
      this.asked.add(fileKey(reference));
      this.views.set(fileKey(reference), "missing");
    }
    for (const view of result.files ?? []) this.views.set(fileKey(view), view);
    this.changed();
  }

  private async ask(): Promise<void> {
    this.timer = undefined;
    const references = [...this.waiting.values()];
    this.waiting.clear();
    for (let start = 0; start < references.length; start += AT_ONCE) {
      await this.load(references.slice(start, start + AT_ONCE));
    }
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
