import type { ConsoleEntry, NetworkRequestEntry } from "@jx-baa/protocol";
import { RingBuffer } from "./ring-buffer";

/** Cap for per-tab console/network observations (memorial 003 design, 500 entries). */
export const OBSERVATION_CAP = 500;

/**
 * Append-only console observation fed by Runtime.consoleAPICalled and
 * Log.entryAdded. Pure state; persistence handled by the caller.
 */
export class ConsoleEventLog {
  private readonly buffer: RingBuffer<ConsoleEntry>;

  constructor(capacity: number = OBSERVATION_CAP) {
    this.buffer = new RingBuffer<ConsoleEntry>(capacity);
  }

  add(entry: ConsoleEntry): void {
    this.buffer.push(entry);
  }

  list(limit?: number): ConsoleEntry[] {
    const all = this.buffer.toArray();
    return limit === undefined ? all : all.slice(-limit);
  }

  serialize(): ConsoleEntry[] {
    return this.buffer.toArray();
  }

  restore(entries: readonly ConsoleEntry[]): void {
    this.buffer.restore(entries);
  }
}

interface NetworkDraft extends NetworkRequestEntry {
  done: boolean;
}

/**
 * Per-tab network observation fed by the CDP Network domain. Merges
 * request/response/failure events by requestId; evicted requests free their
 * merge slot so long sessions stay bounded.
 */
export class NetworkEventLog {
  private readonly order: RingBuffer<string>;
  private readonly byId = new Map<string, NetworkDraft>();

  constructor(capacity: number = OBSERVATION_CAP) {
    this.order = new RingBuffer<string>(capacity);
  }

  onRequestWillBeSent(params: { requestId: string; request: { method: string; url: string }; ts: number }): void {
    if (!this.byId.has(params.requestId)) {
      // The ring may evict the oldest id here — free its merge slot so the
      // byId map stays bounded on long sessions.
      const evicted = this.order.push(params.requestId);
      if (evicted !== undefined) this.byId.delete(evicted);
    }
    this.byId.set(params.requestId, {
      requestId: params.requestId,
      method: params.request.method,
      url: params.request.url,
      status: null,
      ts: params.ts,
      done: false,
    });
  }

  onResponseReceived(params: { requestId: string; status: number; mimeType: string }): void {
    const draft = this.byId.get(params.requestId);
    if (!draft) return;
    draft.status = params.status;
    draft.mimeType = params.mimeType;
  }

  onLoadingFailed(params: { requestId: string; errorText: string; canceled: boolean }): void {
    const draft = this.byId.get(params.requestId);
    if (!draft) return;
    draft.error = params.canceled ? "canceled" : params.errorText;
    draft.done = true;
  }

  onLoadingFinished(requestId: string): void {
    const draft = this.byId.get(requestId);
    if (draft) draft.done = true;
  }

  /** Completed/newest-last view; in-flight requests are omitted. */
  list(limit?: number): NetworkRequestEntry[] {
    const all = this.order
      .toArray()
      .map((id) => this.byId.get(id))
      .filter((d): d is NetworkDraft => d?.done === true)
      .map(({ done: _done, ...entry }) => entry);
    return limit === undefined ? all : all.slice(-limit);
  }

  serialize(): NetworkRequestEntry[] {
    return this.list();
  }

  restore(entries: readonly NetworkRequestEntry[]): void {
    this.order.clear();
    this.byId.clear();
    for (const entry of entries) {
      this.order.push(entry.requestId);
      this.byId.set(entry.requestId, { ...entry, done: true });
    }
  }

  private cap(): number {
    return this.order.capacity;
  }
}
