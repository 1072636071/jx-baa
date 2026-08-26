import { resolve } from "node:path";

export interface Config {
  /** TCP port for the admin HTTP surface + WS relay (bound to 127.0.0.1 only). */
  port: number;
  /** Directory holding auth.json and sessions/. */
  dataDir: string;
  /** Serve the MCP stdio transport (auto-enabled when stdout is not a TTY). */
  stdio: boolean;
}

const DEFAULT_PORT = 8944;

export function loadConfig(argv: string[]): Config {
  let port = Number(process.env.JX_BAA_PORT ?? DEFAULT_PORT);
  let dataDir = process.env.JX_BAA_DATA_DIR ?? resolve(process.cwd(), "data");
  let stdio = false;

  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "--port") {
      port = Number(args.shift());
    } else if (arg === "--data-dir") {
      dataDir = resolve(args.shift() ?? ".");
    } else if (arg === "--stdio") {
      stdio = true;
    }
  }

  if (!Number.isFinite(port) || port <= 0 || port > 65535) port = DEFAULT_PORT;
  return { port, dataDir, stdio };
}
