import { loadConfig } from "./config";
import { createAdminServer } from "./http-admin";
import { buildMcpServer, connectStdio } from "./mcp/server";
import { WsRelay } from "./relay/ws-relay";
import { AuthStore } from "./store/auth-store";
import { SessionIndex } from "./store/session-index";
import { SessionLog, writeSessionAsset } from "./store/session-log";

// Everything logs to stderr: stdout belongs to the MCP stdio transport.
const log = (msg: string): void => console.error(`[jx-baa] ${msg}`);

const config = loadConfig(process.argv.slice(2));
// Auto-enable the MCP stdio transport only when we were not asked to run
// standalone. `JX_BAA_NO_AUTOSTDIO=1` lets an admin-only process (e.g. the
// workbench e2e fixture) stay alive without a WSR/stdin-backed transport.
if (!process.env.JX_BAA_NO_AUTOSTDIO && !config.stdio && !process.stdout.isTTY) config.stdio = true;

const auth = await AuthStore.load(config.dataDir);
const session = await SessionLog.create(config.dataDir);
const sessionIndex = new SessionIndex(session.sessionsBase);
// Begin-of-session boundary event (M3 ticket 01): marks this run's life span.
await session.write({ kind: "session.begin", ts: new Date().toISOString(), sessionId: session.id });

let connected = false;

const httpServer = createAdminServer({
  health: () => ({ connected }),
  listSessions: () => sessionIndex.listSessions(),
  listAssets: (sessionId) => sessionIndex.listAssets(sessionId),
  readLog: (sessionId, cursor, limit) => sessionIndex.readLogPage(sessionId, cursor, limit),
  readNotes: (sessionId) => sessionIndex.readNotes(sessionId),
  writeNote: (sessionId, noteId, text) => sessionIndex.writeNote(sessionId, noteId, text),
  readAsset: (sessionId, name) => sessionIndex.readAsset(sessionId, name),
  saveImage: (sessionId, name, dataUrl) => saveDataUrl(session, sessionId, name, dataUrl),
  saveSvg: (sessionId, name, svg) => {
    const safe = name.endsWith(".svg") ? name : `${name}.svg`;
    const bytes = Buffer.from(svg, "utf8");
    return sessionId ? writeSessionAsset(session.dir, sessionId, safe, bytes) : session.saveAsset(safe, bytes);
  },
  deleteSession: (sessionId) => sessionIndex.deleteSession(sessionId),
  exportArchive: (sessionId) => sessionIndex.exportArchive(sessionId),
});

const relay = new WsRelay(httpServer, auth, log);
httpServer.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    log(`port ${config.port} is already in use — another jx-baa server may be running.`);
    log("hint: set JX_BAA_PORT or pass --port <n>; MCP clients can also pass --data-dir.");
  } else {
    log(`server error: ${error.message}`);
  }
  process.exit(1);
});
relay.on("connect", () => {
  connected = true;
  log("bridge extension connected");
  void session.write({ kind: "relay", ts: new Date().toISOString(), state: "connect" }).catch(() => {});
});
relay.on("disconnect", () => {
  connected = false;
  log("bridge extension disconnected");
  // A relay drop is a transport/lifecycle event, NOT a human takeover — record
  // it as a `relay` event, never as an `intervention` (M3 03 semantics).
  void session.write({ kind: "relay", ts: new Date().toISOString(), state: "disconnect" }).catch(() => {});
});
relay.on("intervention", (ev: { reason: "user-opted-out" | "kill-switch"; tabId?: number }) => {
  log(`intervention: ${ev.reason}${ev.tabId !== undefined ? ` (tab ${ev.tabId})` : ""}`);
  void session
    .write({ kind: "intervention", ts: new Date().toISOString(), reason: ev.reason, ...(ev.tabId !== undefined ? { tabId: ev.tabId } : {}) })
    .catch(() => {});
});

httpServer.listen(config.port, "127.0.0.1", () => {
  log(`relay listening on ws://127.0.0.1:${config.port} (HTTP admin on the same port)`);
  log(`data dir: ${config.dataDir}`);
  log(`session dir: ${session.dir}`);
  if (!auth.token) {
    log(`PAIRING CODE: ${relay.pairingCode}  — enter it in the bridge extension popup`);
  }
});

if (config.stdio) {
  const server = buildMcpServer({ relay, session });
  await connectStdio(server);
  log("MCP stdio transport ready (8 browser_* tools)");

  // When the MCP client goes away, stop the whole process — the listening
  // admin HTTP server would otherwise keep the event loop alive forever.
  process.stdin.on("end", () => {
    log("stdin closed; shutting down");
    void finish();
  });
} else {
  log("standalone mode — MCP clients should launch: jx-baa-mcp (or pnpm --filter @jx-baa/local-server mcp)");
}

process.on("SIGINT", () => {
  log("SIGINT; shutting down");
  void finish();
});

async function finish(): Promise<void> {
  try {
    await session.write({ kind: "session.end", ts: new Date().toISOString() });
  } catch {
    // Best-effort boundary event; don't block shutdown.
  }
  httpServer.close();
  process.exit(0);
}

async function saveDataUrl(session: SessionLog, sessionId: string, name: string, dataUrl: string): Promise<string> {
  const match = /^data:image\/(png|jpeg);base64,(.+)$/.exec(dataUrl);
  if (!match) throw new Error("dataUrl must be a base64 image/png|jpeg URL");
  const ext = match[1] === "jpeg" ? "jpg" : "png";
  const bytes = Buffer.from(match[2], "base64");
  const assetName = name.endsWith(`.${ext}`) ? name : `${name}.${ext}`;
  return sessionId ? writeSessionAsset(session.dir, sessionId, assetName, bytes) : session.saveAsset(assetName, bytes);
}
