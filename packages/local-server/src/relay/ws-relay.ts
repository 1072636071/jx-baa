import { randomInt, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Server as HttpServer, IncomingMessage } from "node:http";
import {
  ClientMessageSchema,
  HandshakeClientSchema,
  PROTOCOL_VERSION,
  SERVER_VERSION,
  type ToolName,
  ToolRequestSchema,
  type ToolResponse,
  safeParse,
} from "@jx-baa/protocol";
import { WebSocket, WebSocketServer } from "ws";

export interface RelayAuth {
  readonly token: string | null;
  matches(candidate: string): boolean;
  issueToken(): Promise<string>;
}

interface PendingCall {
  resolve: (value: ToolResponse) => void;
  timer: ReturnType<typeof setTimeout>;
}

const HANDSHAKE_TIMEOUT_MS = 5_000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const HEARTBEAT_MAX_MISSES = 2;
const CALL_TIMEOUT_MS = 20_000;

/**
 * WS relay bound to 127.0.0.1 (ADR-0001). Exactly one extension client may be
 * connected at a time; the first message must be a handshake carrying either a
 * pairing code (first run) or the previously issued long-term token.
 */
export class WsRelay extends EventEmitter {
  /** Valid until a token is issued or the server restarts. Printed on boot when no token exists yet. */
  readonly pairingCode: string;

  private readonly wss: WebSocketServer;
  private socket: WebSocket | null = null;
  private readonly pending = new Map<string, PendingCall>();
  private missedPongs = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    httpServer: HttpServer,
    private readonly auth: RelayAuth,
    private readonly log: (msg: string) => void = () => {},
  ) {
    super();
    this.pairingCode = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.wss = new WebSocketServer({ server: httpServer, maxPayload: 64 * 1024 * 1024 });
    this.wss.on("connection", (ws, req) => {
      void this.handleConnection(ws, req);
    });
  }

  get isConnected(): boolean {
    return this.socket !== null;
  }

  /** Forward an MCP tool call to the extension and await its tool_res envelope. */
  callTool(
    tool: ToolName,
    params: Record<string, unknown>,
    timeoutMs: number = CALL_TIMEOUT_MS,
  ): Promise<ToolResponse> {
    return new Promise((resolveCall) => {
      const socket = this.socket;
      if (!socket) {
        resolveCall({
          v: PROTOCOL_VERSION,
          type: "tool_res",
          id: "no-socket",
          ok: false,
          error: {
            code: "NOT_CONNECTED",
            message: "Bridge extension is not connected.",
            hint: "Start local-server, load packages/extension/dist unpacked, pair via the popup.",
          },
        });
        return;
      }
      const id = randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolveCall({
          v: PROTOCOL_VERSION,
          type: "tool_res",
          id,
          ok: false,
          error: { code: "TIMEOUT", message: `${tool} timed out after ${timeoutMs} ms.` },
        });
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveCall, timer });
      this.send(socket, ToolRequestSchema.parse({ v: PROTOCOL_VERSION, type: "tool_req", id, tool, params }));
    });
  }

  private send(socket: WebSocket, message: unknown): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  private helloErr(socket: WebSocket, reason: string): void {
    this.send(socket, { v: PROTOCOL_VERSION, type: "hello_err", reason });
    socket.close(4001, reason);
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const origin = req.headers.origin ?? "";
    if (!origin.startsWith("chrome-extension://")) {
      this.helloErr(ws, `rejected origin: ${origin || "(none)"}`);
      return;
    }
    if (this.socket) {
      this.helloErr(ws, "another extension client is already connected");
      return;
    }

    const first = await this.firstMessage(ws);
    if (first === null) {
      this.helloErr(ws, "handshake timed out");
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(first);
    } catch {
      this.helloErr(ws, "handshake is not valid JSON");
      return;
    }
    const hello = safeParse(HandshakeClientSchema, raw);
    if (!hello.ok) {
      this.helloErr(ws, `malformed hello: ${hello.error}`);
      return;
    }

    let token: string;
    if (hello.data.auth.kind === "pairing") {
      if (hello.data.auth.code !== this.pairingCode) {
        this.helloErr(ws, "pairing code mismatch");
        return;
      }
      token = await this.auth.issueToken();
      this.log("pairing accepted; long-term token issued");
    } else {
      if (!this.auth.matches(hello.data.auth.token)) {
        this.helloErr(ws, "invalid token");
        return;
      }
      token = hello.data.auth.token;
    }

    this.send(ws, { v: PROTOCOL_VERSION, type: "hello_ok", token, serverVersion: SERVER_VERSION });

    this.socket = ws;
    this.missedPongs = 0;
    this.emit("connect");

    ws.on("message", (data) => this.handleClientMessage(String(data)));
    ws.on("close", () => this.teardown());
    ws.on("error", () => this.teardown());

    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== ws) return;
      this.missedPongs += 1;
      if (this.missedPongs > HEARTBEAT_MAX_MISSES) {
        ws.terminate();
        return;
      }
      this.send(ws, { v: PROTOCOL_VERSION, type: "ping", ts: Date.now() });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private firstMessage(ws: WebSocket): Promise<string | null> {
    return new Promise((resolveFirst) => {
      let settled = false;
      const timer = setTimeout(() => finish(null), HANDSHAKE_TIMEOUT_MS);
      const onMessage = (data: unknown): void => finish(typeof data === "string" ? data : String(data));
      const onClose = (): void => finish(null);
      const finish = (value: string | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.off("message", onMessage);
        ws.off("close", onClose);
        resolveFirst(value);
      };
      ws.once("message", onMessage);
      ws.once("close", onClose);
    });
  }

  private handleClientMessage(rawJson: string): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawJson);
    } catch {
      return;
    }
    const msg = safeParse(ClientMessageSchema, parsedJson);
    if (!msg.ok) return;

    const m = msg.data;
    if (m.type === "pong") {
      this.missedPongs = 0;
      return;
    }
    if (m.type === "ping") {
      if (this.socket) this.send(this.socket, { v: PROTOCOL_VERSION, type: "pong", ts: Date.now() });
      return;
    }
    if (m.type === "intervention") {
      this.emit("intervention", m);
      return;
    }
    const pending = this.pending.get(m.id);
    if (!pending) return;
    this.pending.delete(m.id);
    clearTimeout(pending.timer);
    pending.resolve(m);
  }

  private teardown(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const hadSocket = this.socket !== null;
    this.socket = null;
    for (const [id, call] of this.pending) {
      clearTimeout(call.timer);
      call.resolve({
        v: PROTOCOL_VERSION,
        type: "tool_res",
        id,
        ok: false,
        error: { code: "DISCONNECTED", message: "Extension disconnected mid-call." },
      });
    }
    this.pending.clear();
    if (hadSocket) this.emit("disconnect");
  }
}
