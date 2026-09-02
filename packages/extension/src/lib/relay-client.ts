import {
  HandshakeServerSchema,
  PROTOCOL_VERSION,
  ServerMessageSchema,
  type ToolName,
  type ToolRequest,
  safeParse,
} from "@jx-baa/protocol";
import { httpAdminBase } from "./assets";
import { type NativeResult, wrapResponse } from "./kernel-tools";

export type RelayState = "idle" | "connecting" | "connected" | "error";

export const DEFAULT_SERVER_URL = "ws://127.0.0.1:8944";

/** Executes one tool call; httpBase is the paired server's HTTP admin origin. */
export type ToolHandler = (
  tool: ToolName,
  params: Record<string, unknown>,
  httpBase: string,
) => Promise<NativeResult>;

// --- chrome.storage helpers -------------------------------------------------

export function storageGet<T>(key: string): Promise<T | null> {
  return new Promise((resolveGet) => {
    chrome.storage.local.get([key], (items) => {
      resolveGet((items as Record<string, T>)[key] ?? null);
    });
  });
}

export function storageSet(key: string, value: unknown): Promise<void> {
  return new Promise((resolveSet) => {
    chrome.storage.local.set({ [key]: value }, () => resolveSet());
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Long-lived relay connection owned by the MV3 service worker.
 * Reconnects forever with exponential backoff; application-level ping/pong
 * keeps the SW alive (<30s activity rule, Chrome 116+) and detects dead peers.
 */
export class RelayClient {
  private ws: WebSocket | null = null;
  private running = false;
  private generation = 0;
  private status: RelayState = "idle";
  private detail = "未启动";

  constructor(
    private readonly deps: { log?: (msg: string) => void; handle: ToolHandler },
  ) {}

  get log(): (msg: string) => void {
    return this.deps.log ?? (() => {});
  }

  snapshot(): { status: RelayState; detail: string } {
    return { status: this.status, detail: this.detail };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.runLoop();
  }

  /** Drop the socket so the loop reconnects immediately (e.g. after entering a pairing code). */
  kick(): void {
    this.generation += 1;
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }

  /** Report a human-arbitration event to the server over the live relay (M3 03). */
  sendIntervention(reason: "user-opted-out" | "kill-switch", tabId?: number): void {
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          v: PROTOCOL_VERSION,
          type: "intervention",
          reason,
          ...(tabId !== undefined ? { tabId } : {}),
        }),
      );
    }
  }

  disconnect(): void {
    this.running = false;
    this.generation += 1;
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
    this.setStatus("idle", "用户手动断开");
  }

  private setStatus(status: RelayState, detail: string): void {
    this.status = status;
    this.detail = detail;
    void storageSet("statusSnapshot", this.snapshot());
  }

  private async runLoop(): Promise<void> {
    let delayMs = 0;
    while (this.running) {
      const genAtStart = this.generation;
      try {
        await this.session();
        if (this.status !== "error") this.setStatus("connecting", "连接丢失，正在重连");
      } catch (error) {
        this.setStatus("error", error instanceof Error ? error.message : String(error));
      }
      if (!this.running) break;
      await this.interruptibleSleep(delayMs, genAtStart);
      delayMs = this.generation !== genAtStart ? 1000 : Math.min(Math.max(delayMs, 1000) * 2, 15_000);
    }
    this.setStatus("idle", "已停止");
  }

  /** Backoff that ends immediately when kick()/disconnect() bumps the generation. */
  private async interruptibleSleep(ms: number, genAtStart: number): Promise<void> {
    const step = 100;
    let waited = 0;
    while (waited < ms && this.running && this.generation === genAtStart) {
      await sleep(Math.min(step, ms - waited));
      waited += step;
    }
  }

  private async session(): Promise<void> {
    const url = (await storageGet<string>("serverUrl")) ?? DEFAULT_SERVER_URL;
    const token = await storageGet<string>("token");
    const pairingCode = await storageGet<string>("pendingPairingCode");

    this.setStatus("connecting", `正在连接 ${url}`);
    const ws = new WebSocket(url);
    this.ws = ws;
    await waitForOpen(ws);

    if (token) {
      ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "hello", auth: { kind: "token", token } }));
    } else if (pairingCode) {
      ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "hello", auth: { kind: "pairing", code: pairingCode } }));
    } else {
      try {
        ws.close();
      } catch {
        // ignore
      }
      throw new Error("尚无配对码 — 请打开扩展弹窗，输入服务器终端打印的配对码");
    }

    const firstRaw = await nextMessage(ws);
    let parsed: unknown;
    try {
      parsed = JSON.parse(firstRaw);
    } catch {
      throw new Error("握手响应不是有效 JSON");
    }
    const hello = safeParse(HandshakeServerSchema, parsed);
    if (!hello.ok) throw new Error(`握手格式错误：${hello.error}`);
    if (hello.data.type === "hello_err") {
      if (token && hello.data.reason.includes("token")) {
        await storageSet("token", null);
        this.log("令牌被拒绝 — 已清除，请用新配对码重新配对");
      }
      throw new Error(hello.data.reason);
    }

    await storageSet("token", hello.data.token);
    await storageSet("pendingPairingCode", null);
    this.setStatus("connected", `已配对 · ${url}`);
    this.log("中继已连接");

    const heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "ping", ts: Date.now() }));
      }
    }, 15_000);

    try {
      await pumpMessages(ws, (message) => {
        void this.handleServerMessage(ws, message);
      });
    } finally {
      clearInterval(heartbeat);
      try {
        ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private async handleServerMessage(ws: WebSocket, rawJson: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }
    const msg = safeParse(ServerMessageSchema, parsed);
    if (!msg.ok) return;

    const m = msg.data;
    if (m.type === "ping") {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "pong", ts: Date.now() }));
      }
      return;
    }
    if (m.type === "pong") return;

    const req: ToolRequest = m;
    let outcome: NativeResult;
    try {
      outcome = await this.deps.handle(req.tool, req.params, httpAdminBase(ws.url));
    } catch (error) {
      outcome = { error: { code: "TOOL_FAILED", message: error instanceof Error ? error.message : String(error) } };
    }
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(wrapResponse(req.id, outcome)));
    }
  }
}

// --- plumbing ---------------------------------------------------------------

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolveOpen, rejectOpen) => {
    const cleanup = (): void => {
      ws.removeEventListener("open", onOpen);
      ws.removeEventListener("close", onClose);
      ws.removeEventListener("error", onError);
    };
    const onOpen = (): void => {
      cleanup();
      resolveOpen();
    };
    const onClose = (): void => {
      cleanup();
      rejectOpen(new Error("握手期间连接关闭"));
    };
    const onError = (): void => {
      cleanup();
      rejectOpen(new Error("无法连接到本地服务器（是否已启动？）"));
    };
    ws.addEventListener("open", onOpen);
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onError);
    if (ws.readyState === WebSocket.OPEN) {
      cleanup();
      resolveOpen();
    }
  });
}

function nextMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolveNext, rejectNext) => {
    const onMessage = (event: MessageEvent): void => {
      cleanup();
      resolveNext(typeof event.data === "string" ? event.data : String(event.data));
    };
    const onClose = (): void => {
      cleanup();
      rejectNext(new Error("握手响应前连接关闭"));
    };
    const cleanup = (): void => {
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", onClose);
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", onClose);
  });
}

function pumpMessages(ws: WebSocket, onEach: (rawJson: string) => void): Promise<void> {
  return new Promise((resolvePump) => {
    const onMessage = (event: MessageEvent): void => {
      onEach(typeof event.data === "string" ? event.data : String(event.data));
    };
    const finish = (): void => {
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", finish);
      ws.removeEventListener("error", finish);
      resolvePump();
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", finish);
    ws.addEventListener("error", finish);
  });
}
