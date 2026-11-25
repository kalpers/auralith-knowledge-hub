import { peopleNamesAction } from "@/app/spaces/[spaceId]/pages/actions";

/** Names of mentioned people, asked for in groups and kept while the editor is open. */
export class PeopleNames {
  private readonly names = new Map<string, string>();
  private readonly asked = new Set<string>();
  private readonly waiting = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  onChange: () => void = () => {};

  constructor(private readonly pageId: string) {}

  add(id: string, name: string): void {
    this.asked.add(id);
    this.names.set(id, name);
  }

  /** The name, or a placeholder until it arrives. */
  get(id: string): string {
    if (!this.asked.has(id)) {
      this.asked.add(id);
      this.waiting.add(id);
      this.timer ??= setTimeout(() => void this.ask(), 50);
    }
    return this.names.get(id) ?? "…";
  }

  private async ask(): Promise<void> {
    this.timer = undefined;
    const userIds = [...this.waiting].slice(0, 500);
    this.waiting.clear();
    const result = await peopleNamesAction({ pageId: this.pageId, userIds }).catch(() => undefined);
    if (result?.status !== "done") return;
    for (const id of userIds) this.names.set(id, "Unknown person");
    for (const { id, name } of result.people ?? []) this.names.set(id, name);
    this.onChange();
  }
}
