/**
 * Fixed-capacity FIFO used for console/network observations (cap 500 per the
 * memorial 003 design). Pure data structure — unit tested, no chrome APIs.
 */
export class RingBuffer<T> {
  private items: T[] = [];

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new Error("capacity must be a positive integer");
  }

  /** Pushes and returns the evicted oldest item, if capacity forced one out. */
  push(item: T): T | undefined {
    let evicted: T | undefined;
    this.items.push(item);
    if (this.items.length > this.capacity) {
      evicted = this.items[0];
      this.items.splice(0, this.items.length - this.capacity);
    }
    return evicted;
  }

  /** Newest last. */
  toArray(): T[] {
    return [...this.items];
  }

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }

  /** Replace contents (oldest first), e.g. restoring from chrome.storage.session. */
  restore(items: readonly T[]): void {
    this.items = [];
    for (const item of items) this.push(item);
  }
}
