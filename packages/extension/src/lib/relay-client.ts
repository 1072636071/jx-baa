import {
  HandshakeServerSchema,
  PROTOCOL_VERSION,
  ServerMessageSchema,
  safeParse,
  type ToolRequest,
} from "@jx-baa/protocol";
import { executeNative, wrapResponse } from "./native-tools";

export type RelayState = "idle" | "connecting" | "connected" | "error";

export const DEFAULT_SERVER_URL = "ws://127.0.0.1:8944";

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
  private detail = "not started";

  constructor(private readonly log: (msg: string) => void = () => {}) {}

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

  disconnect(): void {
    this.running = false;
    this.generation += 1;
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
    this.setStatus("idle", "disconnected by user");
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
        if (this.status !== "error") this.setStatus("connecting", "connection lost; retrying");
      } catch (error) {
        this.setStatus("error", error instanceof Error ? error.message : String(error));
      }
      if (!this.running) break;
      await sleep(delayMs);
      delayMs = this.generation !== genAtStart ? 1000 : Math.min(Math.max(delayMs, 1000) * 2, 15_000);
    }
    this.setStatus("idle", "stopped");
  }

  private async session(): Promise<void> {
    const url = (await storageGet<string>("serverUrl")) ?? DEFAULT_SERVER_URL;
    const token = await storageGet<string>("token");
    const pairingCode = await storageGet<string>("pendingPairingCode");

    this.setStatus("connecting", `connecting ${url}`);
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
      throw new Error("no pairing code yet — open the extension popup and enter the code from the server");
    }

    const firstRaw = await nextMessage(ws);
    let parsed: unknown;
    try {
      parsed = JSON.parse(firstRaw);
    } catch {
      throw new Error("handshake reply is not valid JSON");
    }
    const hello = safeParse(HandshakeServerSchema, parsed);
    if (!hello.ok) throw new Error(`handshake malformed: ${hello.error}`);
    if (hello.data.type === "hello_err") {
      if (token && hello.data.reason.includes("token")) {
        await storageSet("token", null);
        this.log("token rejected — clear it to re-pair with a fresh code");
      }
      throw new Error(hello.data.reason);
    }

    await storageSet("token", hello.data.token);
    await storageSet("pendingPairingCode", null);
    this.setStatus("connected", `paired · ${url}`);
    this.log("relay connected");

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
    const httpUrl = httpAdminBase(ws.url);
    const outcome = await executeNative(req.tool, req.params, (name, dataUrl) =>
      uploadAsset(httpUrl, name, dataUrl),
    );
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
      rejectOpen(new Error("connection closed during handshake"));
    };
    const onError = (): void => {
      cleanup();
      rejectOpen(new Error("cannot reach local-server (is it running?)"));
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
      rejectNext(new Error("closed before handshake reply"));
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

function httpAdminBase(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    return u.origin;
  } catch {
    return "http://127.0.0.1:8944";
  }
}

async function uploadAsset(base: string, name: string, dataUrl: string): Promise<string> {
  const response = await fetch(`${base}/api/assets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, dataUrl }),
  });
  const body = (await response.json()) as { ok: boolean; path?: string; error?: string };
  if (!response.ok || !body.ok || typeof body.path !== "string") {
    throw new Error(body.error ?? `asset upload failed (${response.status})`);
  }
  return body.path;
}
