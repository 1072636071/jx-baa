import type { ToolError } from "@jx-baa/protocol";
import type { BannerState } from "../lib/cs-protocol";
import { classifyAttachError, classifyDetach } from "./detach";
import { ConsoleEventLog, NetworkEventLog, OBSERVATION_CAP } from "./observation-logs";

/** Error carrying a ready-to-send structured tool error out of the kernel. */
export class KernelError extends Error {
  constructor(readonly toolError: ToolError) {
    super(toolError.message);
  }
}

function kernelError(code: string, message: string, hint?: string): KernelError {
  return new KernelError({ code, message, ...(hint ? { hint } : {}) });
}

/** Per-tab kernel record persisted in chrome.storage.session (survives SW restarts). */
interface TabKernelRecord {
  attached: boolean;
  /** User closed the transparency banner — never auto re-attach this tab. */
  optedOut: boolean;
  /**
   * User temporarily took over the page via the banner. Soft state: the tab is
   * fully detached (DevTools usable) but `resume` re-attaches. Outranks
   * degraded; is outranked by optedOut.
   */
  paused: boolean;
  /** Read-only degradation cause; cleared once attaching works again. */
  degradedReason?: "devtools" | "unattachable";
}

const EMPTY_RECORD: TabKernelRecord = { attached: false, optedOut: false, paused: false };

const CDP_VERSION = "1.3";
/** While DevTools holds a tab, re-attach attempts are throttled to this interval. */
const DEGRADED_RETRY_MS = 2_000;

/**
 * Long-lived chrome.debugger session manager (ADR-0001 / memorial 004-D9):
 * - attaches on demand and stays attached (the transparency banner is a feature);
 * - classifies onDetach (banner close = user opt-out, other = DevTools contention);
 * - degrades to content-script read-only while DevTools owns a tab;
 * - persists all per-tab state in chrome.storage.session (MV3 SW discipline);
 * - enables Runtime/Page/Network/Log and routes their events into ring buffers.
 */
export class KernelSession {
  /** In-memory mirrors; rebuilt from storage lazily after an SW restart. */
  private readonly records = new Map<number, TabKernelRecord>();
  private readonly consoles = new Map<number, ConsoleEventLog>();
  private readonly networks = new Map<number, NetworkEventLog>();
  private readonly dirtyLogs = new Set<string>();
  private readonly lastDegradedRetry = new Map<number, number>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Diagnostics channel shared with tool implementations. */
  readonly log: (msg: string) => void;
  /** Fired when a human arbitrates (e.g. closed the transparency banner). */
  private readonly onIntervention?: (reason: "user-opted-out", tabId: number) => void;
  /** Fired after any UI-relevant state change so the SW can refresh the banner. */
  private readonly onStateChange?: (tabId: number) => void;

  constructor(
    log: (msg: string) => void = () => {},
    onIntervention?: (reason: "user-opted-out", tabId: number) => void,
    onStateChange?: (tabId: number) => void,
  ) {
    this.log = log;
    this.onIntervention = onIntervention;
    this.onStateChange = onStateChange;
  }

  /**
   * Register all event listeners. MUST be invoked synchronously at service
   * worker top-level so events wake/restart delivery reliably (MV3 rule).
   */
  install(): void {
    chrome.debugger.onDetach.addListener((source, reason) => {
      void this.handleDetach(source, reason);
    });
    chrome.debugger.onEvent.addListener((source, method, params) => {
      this.handleDebuggerEvent(source, method, params);
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      void this.forgetTab(tabId);
    });
  }

  // --- lifecycle -------------------------------------------------------------

  async ensureAttached(tabId: number): Promise<void> {
    const record = await this.recordFor(tabId);
    if (record.optedOut) {
      throw kernelError(
        "USER_DETACHED",
        "User closed the transparency banner on this tab.",
        "Ask them to allow debugging again (reload the page or reconnect via the popup); never force it.",
      );
    }
    if (record.paused) {
      throw kernelError(
        "WAITING_FOR_HUMAN",
        "该标签页已被用户手动接管，agent 已暂停操作。",
        "等待用户点击横幅上的「恢复共驾」后自动继续，请不要强制重连。",
      );
    }
    if (record.attached && record.degradedReason === undefined) return;

    if (record.degradedReason !== undefined) {
      const last = this.lastDegradedRetry.get(tabId) ?? 0;
      if (Date.now() - last < DEGRADED_RETRY_MS) {
        throw this.degradedError(record.degradedReason);
      }
      this.lastDegradedRetry.set(tabId, Date.now());
    }

    try {
      await chrome.debugger.attach({ tabId }, CDP_VERSION);
    } catch (raw) {
      const message = raw instanceof Error ? raw.message : String(raw);
      await this.applyAttachFailure(tabId, message);
      throw kernelError("KERNEL_ATTACH_FAILED", `chrome.debugger.attach failed: ${message}`);
    }

    record.attached = true;
    record.degradedReason = undefined;
    await this.saveRecord(tabId, record);
    await this.enableDomains(tabId);
    // Let the SW reflect the live session in the page's transparency banner.
    this.onStateChange?.(tabId);
  }

  /**
   * User triggers the banner's「人工接管」: fully detach and mark the tab paused.
   * The next `ensureAttached` returns WAITING_FOR_HUMAN until `resume`.
   */
  async takeOver(tabId: number): Promise<void> {
    const record = await this.recordFor(tabId);
    if (record.optedOut) return; // permanent exit wins; nothing to take over
    record.paused = true;
    record.attached = false;
    record.degradedReason = undefined;
    await this.saveRecord(tabId, record);
    // Fully release the debugger so the human can use DevTools freely.
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Not attached (or already gone) — fine.
    }
    this.log(`tab ${tabId}: user took over — pausing (WAITING_FOR_HUMAN)`);
    this.onStateChange?.(tabId);
  }

  /** User clicks the banner's「恢复共驾」: clear paused and re-attach. */
  async resume(tabId: number): Promise<void> {
    const record = await this.recordFor(tabId);
    if (record.optedOut) return; // paused cannot be resumed after a permanent opt-out
    record.paused = false;
    await this.saveRecord(tabId, record);
    await this.ensureAttached(tabId);
    this.log(`tab ${tabId}: co-driving resumed`);
  }

  /** User clicks the banner's ✕: permanent opt-out, never re-attach. */
  async optOut(tabId: number): Promise<void> {
    const record = await this.recordFor(tabId);
    record.optedOut = true;
    record.attached = false;
    record.paused = false;
    record.degradedReason = undefined;
    await this.saveRecord(tabId, record);
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Not attached — fine.
    }
    this.log(`tab ${tabId}: user chose permanent opt-out`);
    this.onIntervention?.("user-opted-out", tabId);
    this.onStateChange?.(tabId);
  }

  /** Snapshot of the UI-relevant state for the transparency banner. */
  async uiState(tabId: number): Promise<BannerState> {
    const record = await this.recordFor(tabId);
    return { attached: record.attached, paused: record.paused, optedOut: record.optedOut };
  }

  /**
   * Attach outcome when attach() itself threw. A stale session of ours counts
   * as attached (probe proves ownership); "another debugger" = DevTools took
   * the single client slot; anything else is treated as unattachable.
   */
  private async applyAttachFailure(tabId: number, message: string): Promise<void> {
    const record = await this.recordFor(tabId);
    record.attached = false;
    switch (classifyAttachError(message)) {
      case "already-attached": {
        const ours = await this.probeOwnSession(tabId);
        if (ours) {
          record.attached = true;
          record.degradedReason = undefined;
          break;
        }
        record.degradedReason = "devtools";
        this.log(`tab ${tabId}: degraded (DevTools holds the debugger client)`);
        break;
      }
      case "tab-gone":
        // Nothing to remember; callers surface the error.
        record.degradedReason = undefined;
        break;
      default:
        record.degradedReason = "unattachable";
        this.log(`tab ${tabId}: degraded (target cannot be attached: ${message})`);
        break;
    }
    await this.saveRecord(tabId, record);
  }

  /** True when the existing debugger client on the tab answers to us. */
  private async probeOwnSession(tabId: number): Promise<boolean> {
    try {
      await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression: "1" });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Send a CDP command over the long-lived session. If Chrome reports our
   * session vanished without an onDetach (SW restart edge), the stale record
   * is cleared and one re-attach attempt runs before surfacing the failure.
   */
  async send<T = Record<string, unknown>>(tabId: number, method: string, params?: Record<string, unknown>): Promise<T> {
    try {
      return (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;
    } catch (raw) {
      const message = raw instanceof Error ? raw.message : String(raw);
      if (!/not attached|no target with/i.test(message)) throw raw;
      const record = await this.recordFor(tabId);
      record.attached = false;
      await this.saveRecord(tabId, record);
      await this.ensureAttached(tabId);
      return (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;
    }
  }

  /** Human-readable mode label used in tool results. */
  async modeLabel(tabId: number): Promise<string> {
    const record = await this.recordFor(tabId);
    if (record.optedOut) return "user-detached";
    if (record.paused) return "paused";
    if (record.attached && record.degradedReason === undefined) return "kernel";
    if (record.degradedReason) return `degraded:${record.degradedReason}`;
    return "detached";
  }

  /** True when the current op may proceed without the debugger. */
  degradedError(reason: "devtools" | "unattachable"): KernelError {
    return reason === "devtools"
      ? kernelError(
          "DEGRADED_DEVTOOLS",
          "DevTools has the debugger client for this tab; running read-only.",
          "Close DevTools for the tab — the kernel recovers automatically.",
        )
      : kernelError(
          "DEGRADED_UNATTACHABLE",
          "This target cannot be attached (restricted or crashed page).",
          "Operate on a regular http(s) tab instead.",
        );
  }

  /** Drop everything on relay disconnect (popup kill switch / server gone). */
  async detachAll(): Promise<void> {
    const targets = await chrome.debugger.getTargets().catch(() => []);
    const mine = targets.filter((t) => t.attached);
    for (const target of mine) {
      if (target.tabId === undefined) continue;
      try {
        await chrome.debugger.detach({ tabId: target.tabId });
      } catch {
        // Already gone — fine.
      }
      const record = await this.recordFor(target.tabId);
      record.attached = false;
      await this.saveRecord(target.tabId, record);
    }
  }

  // --- observations ------------------------------------------------------------

  consoleFor(tabId: number): Promise<ConsoleEventLog> {
    return this.logsFor(tabId, "console", this.consoles, () => new ConsoleEventLog(OBSERVATION_CAP));
  }

  networkFor(tabId: number): Promise<NetworkEventLog> {
    return this.logsFor(tabId, "net", this.networks, () => new NetworkEventLog(OBSERVATION_CAP));
  }

  private async logsFor<T>(
    tabId: number,
    kind: "console" | "net",
    cache: Map<number, T>,
    create: () => T,
  ): Promise<T> {
    const cached = cache.get(tabId);
    if (cached) return cached;
    const restored = create();
    const key = `klogs-${kind}:${tabId}`;
    const saved = await chrome.storage.session.get([key]);
    const entries = (saved[key] as unknown[] | undefined) ?? [];
    (restored as { restore(entries: unknown[]): void }).restore(entries);
    cache.set(tabId, restored);
    return restored;
  }

  private markDirty(kind: "console" | "net", tabId: number): void {
    this.dirtyLogs.add(`${kind}:${tabId}`);
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushDirty();
    }, 500);
  }

  private async flushDirty(): Promise<void> {
    const batch: Record<string, unknown> = {};
    for (const key of [...this.dirtyLogs]) {
      this.dirtyLogs.delete(key);
      const [kind, tabIdRaw] = key.split(":") as ["console" | "net", string];
      const tabId = Number(tabIdRaw);
      const entries =
        kind === "console"
          ? this.consoles.get(tabId)?.serialize()
          : this.networks.get(tabId)?.serialize();
      if (entries) batch[`klogs-${kind}:${tabId}`] = entries;
    }
    if (Object.keys(batch).length > 0) {
      await chrome.storage.session.set(batch).catch(() => {});
    }
  }

  // --- event routing -----------------------------------------------------------

  private async handleDetach(source: chrome.debugger.Debuggee, reason: string | undefined): Promise<void> {
    if (source.tabId === undefined) return;
    const tabId = source.tabId;
    const kind = classifyDetach(reason);

    if (kind === "tab-closed") {
      await this.forgetTab(tabId);
      return;
    }

    const record = await this.recordFor(tabId);
    record.attached = false;
    if (record.paused) {
      // A detach while paused (e.g. a competing tool) must not degrade or
      // auto-reattach — the human is in control until they click resume.
      await this.saveRecord(tabId, record);
      return;
    }
    if (kind === "user-opted-out") {
      // The user closed the transparency banner: they opted out. Persist the
      // veto (storage.session) so a later SW restart cannot silently re-attach.
      record.optedOut = true;
      record.degradedReason = undefined;
      this.log(`tab ${tabId}: user closed the transparency banner — staying detached`);
      this.onIntervention?.("user-opted-out", tabId);
      this.onStateChange?.(tabId);
    } else {
      // DevTools contention (or another transient detach): PRD asks for one
      // quick automatic retry before settling into degraded read-only mode.
      record.degradedReason = "devtools";
      this.log(`tab ${tabId}: debugger detached (${reason ?? "unknown"}) — quick retry, then degrade`);
      void this.scheduleReattach(tabId);
    }
    await this.saveRecord(tabId, record);
  }

  /** Bounded automatic recovery after a contention detach (3 tries, ~1.5 s total). */
  private scheduleReattach(tabId: number, attempt = 1): void {
    if (attempt > 3) return;
    setTimeout(() => {
      void this.recordFor(tabId)
        .then(async (record) => {
          if (record.attached || record.optedOut || record.paused || !record.degradedReason) return;
          try {
            await this.ensureAttached(tabId);
            const fresh = await this.recordFor(tabId);
            fresh.attached = true;
            fresh.degradedReason = undefined;
            await this.saveRecord(tabId, fresh);
            this.log(`tab ${tabId}: debugger session recovered (retry ${attempt})`);
          } catch {
            this.scheduleReattach(tabId, attempt + 1);
          }
        })
        .catch(() => {});
    }, 500 * attempt);
  }

  private handleDebuggerEvent(
    source: chrome.debugger.Debuggee,
    method: string,
    params: object | undefined,
  ): void {
    const kernelDomains = !method.startsWith("Network.") && !method.startsWith("Runtime.") && !method.startsWith("Log.");
    if (source.tabId === undefined || kernelDomains) {
      return;
    }
    const tabId = source.tabId;
    const p = params as Record<string, unknown> | undefined;

    switch (method) {
      case "Runtime.consoleAPICalled": {
        const args = Array.isArray(p?.args) ? (p.args as { value?: unknown; description?: string }[]) : [];
        const text = args
          .map((a) => (typeof a.value === "string" ? a.value : (a.description ?? JSON.stringify(a.value ?? null))))
          .join(" ");
        void this.recordConsoleEvent(tabId, (log) =>
          log.add({
            ts: cdpTimestampToMs(p?.timestamp),
            level: String(p?.type ?? "log"),
            text,
          }),
        );
        return;
      }
      case "Log.entryAdded": {
        const entry = p?.entry as { level?: string; text?: string; timestamp?: number } | undefined;
        void this.recordConsoleEvent(tabId, (log) =>
          log.add({
            ts: cdpTimestampToMs(entry?.timestamp),
            level: String(entry?.level ?? "info"),
            text: String(entry?.text ?? ""),
          }),
        );
        return;
      }
      case "Network.requestWillBeSent": {
        const request = p?.request as { method?: string; url?: string } | undefined;
        void this.recordNetworkEvent(tabId, (log) =>
          log.onRequestWillBeSent({
            requestId: String(p?.requestId),
            request: { method: String(request?.method ?? "GET"), url: String(request?.url ?? "") },
            ts: cdpTimestampToMs(p?.timestamp),
          }),
        );
        return;
      }
      case "Network.responseReceived": {
        const response = p?.response as { status?: number; mimeType?: string } | undefined;
        void this.recordNetworkEvent(tabId, (log) =>
          log.onResponseReceived({
            requestId: String(p?.requestId),
            status: Number(response?.status ?? 0),
            mimeType: String(response?.mimeType ?? ""),
          }),
        );
        return;
      }
      case "Network.loadingFailed": {
        void this.recordNetworkEvent(tabId, (log) =>
          log.onLoadingFailed({
            requestId: String(p?.requestId),
            errorText: String(p?.errorText ?? "failed"),
            canceled: Boolean(p?.canceled),
          }),
        );
        return;
      }
      case "Network.loadingFinished": {
        void this.recordNetworkEvent(tabId, (log) => log.onLoadingFinished(String(p?.requestId)));
        return;
      }
      default:
    }
  }

  private async recordConsoleEvent(tabId: number, fn: (log: ConsoleEventLog) => void): Promise<void> {
    const log = await this.consoleFor(tabId);
    fn(log);
    this.markDirty("console", tabId);
  }

  private async recordNetworkEvent(tabId: number, fn: (log: NetworkEventLog) => void): Promise<void> {
    const log = await this.networkFor(tabId);
    fn(log);
    this.markDirty("net", tabId);
  }

  // --- storage -----------------------------------------------------------------

  private async recordFor(tabId: number): Promise<TabKernelRecord> {
    const cached = this.records.get(tabId);
    if (cached) return cached;
    const key = `kernel:${tabId}`;
    const saved = await chrome.storage.session.get([key]);
    const record = (saved[key] as TabKernelRecord | undefined) ?? { ...EMPTY_RECORD };
    this.records.set(tabId, record);
    return record;
  }

  private async saveRecord(tabId: number, record: TabKernelRecord): Promise<void> {
    this.records.set(tabId, record);
    const key = `kernel:${tabId}`;
    if (record.attached || record.optedOut || record.paused || record.degradedReason) {
      await chrome.storage.session.set({ [key]: record }).catch(() => {});
    } else {
      await chrome.storage.session.remove(key).catch(() => {});
      this.records.delete(tabId);
    }
  }

  private async forgetTab(tabId: number): Promise<void> {
    this.records.delete(tabId);
    this.consoles.delete(tabId);
    this.networks.delete(tabId);
    this.lastDegradedRetry.delete(tabId);
    await chrome.storage.session
      .remove([`kernel:${tabId}`, `klogs-console:${tabId}`, `klogs-net:${tabId}`])
      .catch(() => {});
  }

  private async enableDomains(tabId: number): Promise<void> {
    for (const method of ["Runtime.enable", "Page.enable", "Network.enable", "Log.enable"]) {
      try {
        await chrome.debugger.sendCommand({ tabId }, method);
      } catch (raw) {
        const message = raw instanceof Error ? raw.message : String(raw);
        this.log(`tab ${tabId}: ${method} failed: ${message}`);
      }
    }
  }
}

/** CDP event timestamps are epoch seconds; normalize to epoch ms. */
function cdpTimestampToMs(seconds: unknown): number {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : Date.now();
}
