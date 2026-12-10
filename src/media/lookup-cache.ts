/** Short-lived, bounded read coalescing. Never shared across backend instances. */
export class LookupCache<T> {
  private readonly stored = new Map<string, { value: T; expires: number }>();
  private readonly pending = new Map<string, Promise<T>>();
  constructor(private readonly now = Date.now, private readonly max = 64, private readonly inFlightLimit = 24) {}

  get(key: string, ttl: number, load: () => Promise<T>, usable: (value: T) => boolean) {
    const item = this.stored.get(key);
    if (item) {
      if (item.expires > this.now() && ttl > 0) return Promise.resolve(item.value);
      this.stored.delete(key);
    }
    const previous = this.pending.get(key);
    if (previous) return previous;
    if (this.pending.size >= this.inFlightLimit) return Promise.reject(new Error('Media API lookups are busy. Try again shortly.'));
    const task = Promise.resolve().then(load).then(value => {
      if (ttl > 0 && usable(value)) {
        if (this.stored.size >= this.max) this.stored.delete(this.stored.keys().next().value!);
        this.stored.set(key, { value, expires: this.now() + ttl });
      }
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}
