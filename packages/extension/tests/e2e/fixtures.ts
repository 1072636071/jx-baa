import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BrowserContext,
  type Page,
  type Worker,
  test as base,
  chromium,
  expect,
} from "@playwright/test";
import { startFixtureServer } from "./fixture-server";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIST = path.resolve(HERE, "../../dist");
const LOCAL_SERVER_DIR = path.resolve(HERE, "../../../local-server");
const REPO_ROOT = path.resolve(LOCAL_SERVER_DIR, "../..");
export const DATA_DIR = path.join(REPO_ROOT, ".temp", "e2e", "data");

export const RELAY_PORT = Number(process.env.JX_BAA_TEST_PORT ?? 8977);
export const FIXTURE_PORT = Number(process.env.JX_BAA_FIXTURE_PORT ?? 3110);
export const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/`;

// ---------------------------------------------------------------------------
// MCP stdio driver — speaks JSON-RPC to @jx-baa/local-server like a real client
// ---------------------------------------------------------------------------

interface PendingCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

export class McpDriver {
  private child: ChildProcess | null = null;
  private stdoutBuffer = "";
  private stderrText = "";
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private readonly readyPromise: Promise<void>;

  /** Six-digit pairing code parsed from the server's boot log. */
  pairingCode = "";

  constructor() {
    // Ready ONLY once the pairing code has been captured — resolving earlier
    // races the boot-log ordering and yields an empty code.
    this.readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("local-server never printed a pairing code")), 30_000);
      this.settleReady = () => {
        clearTimeout(timer);
        resolve();
      };
      this.failReady = (reason) => {
        clearTimeout(timer);
        reject(reason);
      };
    });
  }

  private settleReady: () => void = () => {};
  private failReady: (reason: Error) => void = () => {};

  async start(): Promise<void> {
    // Fresh auth every run so the server always prints a pairing code.
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(DATA_DIR, { recursive: true });
    this.child = spawn(process.execPath, ["--import", "tsx", "src/main.ts", "--stdio"], {
      cwd: LOCAL_SERVER_DIR,
      env: {
        ...process.env,
        JX_BAA_PORT: String(RELAY_PORT),
        JX_BAA_DATA_DIR: DATA_DIR,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout = this.child.stdout;
    const stderr = this.child.stderr;
    if (!stdout || !stderr) throw new Error("local-server spawned without stdio pipes");
    stdout.setEncoding("utf8");
    stdout.on("data", (chunk: string) => this.onStdout(chunk));
    stderr.setEncoding("utf8");
    stderr.on("data", (chunk: string) => this.onStderr(chunk));
    this.child.on("exit", (code) => {
      if (this.pairingCode === "") this.failReady(new Error(`local-server exited early (code=${code})`));
    });
    await this.readyPromise;
  }

  stop(): void {
    this.child?.kill();
    this.child = null;
  }

  async initialize(): Promise<void> {
    const res = await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "jx-baa-e2e", version: "0.0.1" },
    });
    if (!res.result) throw new Error(`MCP initialize failed: ${JSON.stringify(res)}`);
    this.notify("notifications/initialized");
  }

  /** Call a browser_* tool; returns the structured payload inside content[0].text. */
  async callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolCallPayload> {
    const res = await this.request("tools/call", { name, arguments: args });
    const text = (res.result as { content?: { text?: string }[] } | undefined)?.content?.[0]?.text;
    if (typeof text !== "string") throw new Error(`tool call ${name} returned no text payload: ${JSON.stringify(res)}`);
    return JSON.parse(text) as ToolCallPayload;
  }

  private request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request ${method} timed out`));
      }, 60_000);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private notify(method: string): void {
    this.send({ jsonrpc: "2.0", method });
  }

  private send(message: object): void {
    this.child?.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  private onStdout(chunk: string): void {
    let buffer = this.stdoutBuffer + chunk;
    for (;;) {
      const idx = buffer.indexOf("\n");
      if (idx < 0) break;
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const id = msg.id as number | undefined;
      if (typeof id === "number" && this.pending.has(id)) {
        const pending = this.pending.get(id);
        if (!pending) continue;
        clearTimeout(pending.timer);
        this.pending.delete(id);
        pending.resolve(msg);
      }
    }
    this.stdoutBuffer = buffer;
  }

  private onStderr(chunk: string): void {
    this.stderrText += chunk;
    for (const line of this.stderrText.split("\n")) {
      const match = /PAIRING CODE: (\d{6})/.exec(line);
      if (match && this.pairingCode === "") {
        this.pairingCode = match[1];
        this.settleReady();
      }
    }
    // Keep the tail bounded.
    if (this.stderrText.length > 64_000) this.stderrText = this.stderrText.slice(-32_000);
  }
}

export interface ToolErrorPayload {
  code?: string;
  message?: string;
  hint?: string;
}

export interface ToolCallPayload {
  ok: boolean;
  error?: ToolErrorPayload;
  // biome-ignore lint/suspicious/noExplicitAny: tool results are intentionally opaque at the driver level
  result?: any;
}

// ---------------------------------------------------------------------------
// Extension context + pairing helpers
// ---------------------------------------------------------------------------

/** MV3 extensions need Chromium's new headless mode (test-harness only — the product itself has no headless path). */
export async function launchExtensionContext(): Promise<{ context: BrowserContext; sw: Worker; extensionId: string }> {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 720 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 20_000 });
  const extensionId = await sw.evaluate(() => chrome.runtime.id);
  return { context, sw, extensionId };
}

export async function pairPopup(
  context: BrowserContext,
  extensionId: string,
  relayPort: number,
  pairingCode: string,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.fill("#server-url", `ws://127.0.0.1:${relayPort}`);
  await page.fill("#pairing-code", pairingCode);
  await page.click("#pair");
  await expect(page.locator("#status-text")).toContainText("connected", { timeout: 20_000 });
  return page;
}

export async function waitForRelayReady(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${RELAY_PORT}/api/health`);
      const body = (await res.json()) as { connected?: boolean };
      if (body.connected === true) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("extension never connected to the relay");
}

// ---------------------------------------------------------------------------
// Shared fixtures (one server + one browser for the whole suite)
// ---------------------------------------------------------------------------

export interface TestWorld {
  driver: McpDriver;
  context: BrowserContext;
  popup: Page;
  extensionId: string;
}

// biome-ignore lint/suspicious/noEmptyInterface: placeholder for future per-test fixtures
interface TestFixtures {}

export const test = base.extend<TestFixtures, { world: TestWorld }>({
  world: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature
    async ({}, use) => {
      const fixtureServer = await startFixtureServer(FIXTURE_PORT);
      const driver = new McpDriver();
      await driver.start();
      await driver.initialize();

      const { context, extensionId } = await launchExtensionContext();
      const popup = await pairPopup(context, extensionId, RELAY_PORT, driver.pairingCode);
      await waitForRelayReady();

      await use({ driver, context, popup, extensionId });

      await context.close();
      driver.stop();
      fixtureServer.close();
    },
    { scope: "worker" },
  ],
});

export { expect };
