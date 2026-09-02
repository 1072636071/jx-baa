import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KernelError, KernelSession } from "../../src/kernel/kernel-session";

/**
 * Minimal chrome.* substitute sufficient to exercise KernelSession's
 * takeover state machine (attach / takeOver / resume / optOut) without a
 * browser. Only the touched surface is stubbed.
 */

type Listener = (...args: unknown[]) => void;

function stubChrome() {
  const session = new Map<string, unknown>();
  const attachedTabs = new Set<number>();
  const detachListeners: Listener[] = [];

  const chrome = {
    debugger: {
      onDetach: { addListener: (fn: Listener) => detachListeners.push(fn) },
      onEvent: { addListener: () => {} },
      attach: async ({ tabId }: { tabId: number }) => {
        if (attachedTabs.has(tabId)) throw new Error("Another debugger is already attached");
        attachedTabs.add(tabId);
      },
      detach: async ({ tabId }: { tabId: number }) => {
        attachedTabs.delete(tabId);
      },
      sendCommand: async (_opts: unknown, method: string) => {
        // enableDomains calls Runtime.enable, Page.enable, Network.enable, Log.enable.
        if (method.includes("enable")) return {};
        throw new Error(`unexpected sendCommand ${method}`);
      },
      getTargets: async () => [],
    },
    storage: {
      session: {
        get: async (keys: string[]) => {
          const out: Record<string, unknown> = {};
          for (const k of keys) if (session.has(k)) out[k] = session.get(k);
          return out;
        },
        set: async (obj: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(obj)) session.set(k, v);
        },
        remove: async (keys: string[]) => {
          for (const k of keys) session.delete(k);
        },
      },
    },
    tabs: {
      onRemoved: { addListener: () => {} },
      get: async () => ({}),
      query: async () => [],
    },
  };

  return {
    chrome,
    attachedTabs,
    detachListeners,
  };
}

let kernel: KernelSession;
let attachedTabs: Set<number>;
let captured: { tabId: number; reason?: string }[] = [];
let stateChangePushes: number[] = [];

beforeEach(() => {
  const ctx = stubChrome();
  (globalThis as { chrome?: unknown }).chrome = ctx.chrome;
  attachedTabs = ctx.attachedTabs;
  captured = [];
  stateChangePushes = [];
  kernel = new KernelSession(
    () => {},
    (reason, tabId) => captured.push({ tabId, reason }),
    (tabId) => stateChangePushes.push(tabId),
  );
});

afterEach(() => {
  (globalThis as { chrome?: unknown }).chrome = undefined;
});

async function attachOnce(tabId = 7): Promise<void> {
  await kernel.ensureAttached(tabId);
}

describe("manual takeover state machine", () => {
  it("attaches a fresh tab and leaves the debugger attached", async () => {
    await attachOnce();
    expect(attachedTabs.has(7)).toBe(true);
    expect(stateChangePushes).toContain(7); // banner notified on attach
  });

  it("takeOver detaches and ensureAttached then returns WAITING_FOR_HUMAN", async () => {
    await attachOnce();
    await kernel.takeOver(7);

    expect(attachedTabs.has(7)).toBe(false);
    expect(await kernel.modeLabel(7)).toBe("paused");

    await expect(kernel.ensureAttached(7)).rejects.toMatchObject({
      toolError: { code: "WAITING_FOR_HUMAN" },
    });
    // Stays detached; nothing auto-reattached it.
    expect(attachedTabs.has(7)).toBe(false);
  });

  it("resume clears paused and re-attaches", async () => {
    await attachOnce();
    await kernel.takeOver(7);
    await expect(kernel.ensureAttached(7)).rejects.toMatchObject({ toolError: { code: "WAITING_FOR_HUMAN" } });

    await kernel.resume(7);
    await expect(kernel.ensureAttached(7)).resolves.toBeUndefined();
    expect(attachedTabs.has(7)).toBe(true);
    expect(await kernel.modeLabel(7)).toBe("kernel");
  });

  it("takeOver → resume → takeOver remains repeatable", async () => {
    for (let round = 0; round < 2; round++) {
      await attachOnce();
      await kernel.takeOver(7);
      await expect(kernel.ensureAttached(7)).rejects.toMatchObject({ toolError: { code: "WAITING_FOR_HUMAN" } });
      await kernel.resume(7);
      await expect(kernel.ensureAttached(7)).resolves.toBeUndefined();
    }
  });

  it("optOut (✕) is permanent and outranks resume", async () => {
    await attachOnce();
    await kernel.takeOver(7);
    await kernel.optOut(7);

    // Not resumable after permanent exit.
    await kernel.resume(7);
    await expect(kernel.ensureAttached(7)).rejects.toMatchObject({
      toolError: { code: "USER_DETACHED" },
    });
    expect(attachedTabs.has(7)).toBe(false);
    // The opt-out is recorded as an intervention for the session log.
    expect(captured).toContainEqual({ tabId: 7, reason: "user-opted-out" });
  });
});

describe("KernelError carries structured ToolError", () => {
  it("exposes code/message/hint through toolError", async () => {
    await attachOnce();
    await kernel.takeOver(7);
    try {
      await kernel.ensureAttached(7);
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(KernelError);
      const te = (error as KernelError).toolError;
      expect(te.code).toBe("WAITING_FOR_HUMAN");
      expect(te.message).toContain("已暂停");
      expect(te.hint).toContain("恢复共驾");
    }
  });
});