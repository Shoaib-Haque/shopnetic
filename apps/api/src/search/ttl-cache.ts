/**
 * Small in-process cache for answers that are the same for every visitor (RV-16). Callers that ask for
 * a key that is being loaded wait for that one load. A failed load is not kept.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, { value: Promise<T>; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const known = this.entries.get(key);
    if (known && known.expiresAt > Date.now()) return known.value;

    this.entries.delete(key);
    // A Map keeps the order of insertion, so the first key is the oldest.
    const oldest = this.entries.keys().next();
    if (this.entries.size >= this.maxEntries && !oldest.done) this.entries.delete(oldest.value);

    const value = load();
    const entry = { value, expiresAt: Date.now() + this.ttlMs };
    this.entries.set(key, entry);
    value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return value;
  }
}
