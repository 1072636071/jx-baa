import { type Server, createServer } from "node:http";

interface AdminOptions {
  health: () => { connected: boolean };
  saveAsset: (name: string, dataUrl: string) => Promise<string>;
}

const MAX_BODY_BYTES = 64 * 1024 * 1024;

/** Plain HTTP surface sharing the relay port: /api/health + /api/assets upload. */
export function createAdminServer(options: AdminOptions): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/api/health") {
      respond(res, 200, { ok: true, ...options.health() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/assets") {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        void (async () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
              name?: unknown;
              dataUrl?: unknown;
            };
            if (typeof body.name !== "string" || typeof body.dataUrl !== "string") {
              respond(res, 400, { ok: false, error: "name and dataUrl are required" });
              return;
            }
            const path = await options.saveAsset(body.name, body.dataUrl);
            respond(res, 200, { ok: true, path });
          } catch (error) {
            respond(res, 400, { ok: false, error: String(error) });
          }
        })();
      });
      return;
    }

    respond(res, 404, { ok: false, error: "not found" });
  });
}

function respond(res: import("node:http").ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
