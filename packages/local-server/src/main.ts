import { loadConfig } from "./config";
import { createAdminServer } from "./http-admin";
import { buildMcpServer, connectStdio } from "./mcp/server";
import { WsRelay } from "./relay/ws-relay";
import { AuthStore } from "./store/auth-store";
import { SessionLog } from "./store/session-log";

// Everything logs to stderr: stdout belongs to the MCP stdio transport.
const log = (msg: string): void => console.error(`[jx-baa] ${msg}`);

const config = loadConfig(process.argv.slice(2));
if (!config.stdio && !process.stdout.isTTY) config.stdio = true;

const auth = await AuthStore.load(config.dataDir);
const session = await SessionLog.create(config.dataDir);

let connected = false;

const httpServer = createAdminServer({
  health: () => ({ connected }),
  saveAsset: (name, dataUrl) => saveDataUrl(session, name, dataUrl),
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
  void session.event("relay", { state: "connect" }).catch(() => {});
});
relay.on("disconnect", () => {
  connected = false;
  log("bridge extension disconnected");
  void session.event("relay", { state: "disconnect" }).catch(() => {});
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
    httpServer.close();
    process.exit(0);
  });
} else {
  log("standalone mode — MCP clients should launch: jx-baa-mcp (or pnpm --filter @jx-baa/local-server mcp)");
}

process.on("SIGINT", () => {
  log("SIGINT; shutting down");
  httpServer.close();
  process.exit(0);
});

async function saveDataUrl(session: SessionLog, name: string, dataUrl: string): Promise<string> {
  const match = /^data:image\/(png|jpeg);base64,(.+)$/.exec(dataUrl);
  if (!match) throw new Error("dataUrl must be a base64 image/png|jpeg URL");
  const ext = match[1] === "jpeg" ? "jpg" : "png";
  const bytes = Buffer.from(match[2], "base64");
  return session.saveAsset(name.endsWith(`.${ext}`) ? name : `${name}.${ext}`, bytes);
}
