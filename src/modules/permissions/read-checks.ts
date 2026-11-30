/**
 * Read-only checks kept for one request of a signed-in screen (Phase 18 A1). A screen makes many
 * loads, each in its own transaction, and each would otherwise check the person, and the page it
 * reads, all over again. Only checks made without a lock use this, so commands, which lock, still
 * check in their own transaction. Entries are kept per person, so an actor copied for someone
 * else never sees another person's checks.
 */
export class ReadChecks {
  private readonly entries = new Map<string, Promise<unknown>>();

  /** The answer for `key`, loading it once. A failure isn't kept, so the next caller tries again. */
  remember<T>(key: string, load: () => Promise<T>): Promise<T> {
    const found = this.entries.get(key) as Promise<T> | undefined;
    if (found) return found;
    const loading = load();
    this.entries.set(key, loading);
    loading.catch(() => this.entries.delete(key));
    return loading;
  }
}
