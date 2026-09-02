import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { test as base, expect } from "@playwright/test";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../../..");
const LOCAL_SERVER_DIR = path.resolve(REPO_ROOT, "packages/local-server");
export const DIST = path.resolve(REPO_ROOT, "packages/workbench/dist");
export const DATA_DIR = path.join(REPO_ROOT, ".temp", "e2e", "workbench", "data");
export const RELAY_PORT = Number(process.env.JX_BAA_TEST_PORT ?? 8967);
const STATIC_PORT = Number(process.env.JX_BAA_WB_PORT ?? 8968);

export const API_BASE = `http://127.0.0.1:${RELAY_PORT}`;
export const STATIC_URL = `http://127.0.0.1:${STATIC_PORT}/`;

// ---------------------------------------------------------------------------
// local-server child + workbench static server (no extension needed for M2)
// ---------------------------------------------------------------------------

function startLocalServer(): Promise<ChildProcess> {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "src/main.ts", "--port", String(RELAY_PORT), "--data-dir", DATA_DIR],
    { cwd: LOCAL_SERVER_DIR, env: { ...process.env, JX_BAA_NO_AUTOSTDIO: "1" } },
  );
  // Wait until the HTTP admin surface answers /api/sessions.
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("local-server never came up for the workbench e2e"));
    }, 30_000);
    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/sessions`);
        if (res.ok) {
          clearTimeout(timer);
          resolve(child);
          return;
        }
      } catch {
        // not up yet
      }
      setTimeout(() => void poll(), 250);
    };
    void poll();
  });
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

function startStaticServer(): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const file = path.resolve(DIST, rel);
      if (!file.startsWith(path.resolve(DIST))) {
        res.writeHead(403);
        res.end("forbidden");
        return;
      }
      try {
        const data = readFileSync(file);
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, { "content-type": MIME_BY_EXT[ext] ?? "application/octet-stream" });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("not found");
      }
    });
    server.listen(STATIC_PORT, "127.0.0.1", () => resolve(server));
  });
}

// ---------------------------------------------------------------------------
// deterministic solid-colour PNG helper (local-server has no test image dep)
// ---------------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Build a solid-colour PNG data URL for seeding capture-wall fixtures. */
export function solidPngDataUrl(width: number, height: number, rgb: [number, number, number]): string {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    raw[row] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 3] = rgb[0];
      raw[row + 1 + x * 3 + 1] = rgb[1];
      raw[row + 1 + x * 3 + 2] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

// ---------------------------------------------------------------------------
// shared worker fixture: one local-server + one static host for the suite
// ---------------------------------------------------------------------------

export interface WorldHandles {
  child: ChildProcess;
  staticServer: Server;
}

export async function startWorld(): Promise<WorldHandles> {
  const child = await startLocalServer();
  const staticServer = await startStaticServer();
  return { child, staticServer };
}

export function stopWorld(world: WorldHandles): void {
  world.staticServer.close();
  world.child.kill();
}

export interface WorkbenchWorld {
  apiBase: string;
  staticUrl: string;
}

export const test = base.extend<{ world: WorkbenchWorld }>({
  world: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature
    async ({}, use) => {
      const handles = await startWorld();
      await use({ apiBase: API_BASE, staticUrl: STATIC_URL });
      stopWorld(handles);
    },
    { scope: "test" },
  ],
});

/** Seed the server's live session with a screenshot asset; returns its name. */
export async function seedScreenshot(
  page: import("@playwright/test").Page,
  world: { apiBase: string },
): Promise<string> {
  return seedScreenshotInto(page, world, "shot.png");
}

/** Seed a screenshot into a specific session (empty id = live session). */
export async function seedScreenshotInto(
  page: import("@playwright/test").Page,
  world: { apiBase: string },
  name: string,
  sessionId = "",
): Promise<string> {
  await page.request.post(`${world.apiBase}/api/assets`, {
    data: { name, dataUrl: solidPngDataUrl(64, 48, [30, 60, 160]), sessionId },
  });
  return name;
}

/** Convenience: the workbench app URL pointing at the seeded server. */
export function appUrl(extra: string): string {
  return `${STATIC_URL}?server=${encodeURIComponent(API_BASE)}${extra}`;
}

export { expect };