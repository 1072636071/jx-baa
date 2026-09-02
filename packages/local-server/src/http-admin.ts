import { type Server, createServer } from "node:http";
import {
  type AssetInfo,
  type AssetKind,
  type LogPage,
  type SessionMeta,
  type SessionNote,
  isTraversalSegment,
} from "./store/session-index";

interface AdminOptions {
  health: () => { connected: boolean };
  listSessions: () => Promise<SessionMeta[]>;
  listAssets: (sessionId: string) => Promise<AssetInfo[]>;
  /** Read a page of a session log (validated events). */
  readLog: (sessionId: string, cursor: number, limit: number) => Promise<LogPage & { total: number }>;
  /** Read all notes for a session. */
  readNotes: (sessionId: string) => Promise<SessionNote[]>;
  /** Append a human note to a session. */
  writeNote: (sessionId: string, noteId: string, text: string) => Promise<void>;
  /** Read a session asset for browser delivery; null when missing/unsupported. */
  readAsset: (sessionId: string, name: string) => Promise<{ bytes: Buffer; kind: AssetKind } | null>;
  /** Save a raster image from a base64 PNG/JPEG data URL. `sessionId` empty = live session. */
  saveImage: (sessionId: string, name: string, dataUrl: string) => Promise<string>;
  /** Save editable SVG text into a session's asset directory. `sessionId` empty = live session. */
  saveSvg: (sessionId: string, name: string, svg: string) => Promise<string>;
  /** Remove a session directory (assets + log) entirely. */
  deleteSession: (sessionId: string) => Promise<void>;
  /** Package a session into a self-contained ZIP (log + notes + assets). */
  exportArchive: (sessionId: string) => Promise<Buffer>;
}

const MAX_BODY_BYTES = 64 * 1024 * 1024;

const MIME_BY_KIND: Record<AssetKind, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
};

/** Plain HTTP surface sharing the relay port: health, session index + assets,
 *  upload (image data URL or editable SVG). This is the only read/write path
 *  the workbench uses for the capture wall + annotation save/export flow. */
export function createAdminServer(options: AdminOptions): Server {
  return createServer((req, res) => {
    applyCors(req, res);
    // CORS preflight for the browser-supplied workbench origin.
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/api/health") {
      respond(res, 200, { ok: true, ...options.health() });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/sessions") {
      void options
        .listSessions()
        .then((sessions) => respond(res, 200, { ok: true, sessions }))
        .catch((error) => respond(res, 500, { ok: false, error: String(error) }));
      return;
    }

    const assets = /^\/api\/sessions\/([^/]+)\/assets$/.exec(url.pathname);
    if (req.method === "GET" && assets) {
      const sessionId = safeSegment(decodeURIComponent(assets[1] ?? ""));
      if (!sessionId) {
        respond(res, 400, { ok: false, error: "invalid path segment" });
        return;
      }
      void options
        .listAssets(sessionId)
        .then((assetsList) => respond(res, 200, { ok: true, assets: assetsList }))
        .catch((error) => respond(res, 500, { ok: false, error: String(error) }));
      return;
    }

    const logPage = /^\/api\/sessions\/([^/]+)\/log$/.exec(url.pathname);
    if (req.method === "GET" && logPage) {
      const sessionId = safeSegment(decodeURIComponent(logPage[1] ?? ""));
      if (!sessionId) {
        respond(res, 400, { ok: false, error: "invalid path segment" });
        return;
      }
      const cursorRaw = Number(url.searchParams.get("cursor") ?? "0");
      const limitRaw = Number(url.searchParams.get("limit") ?? "100");
      const cursor = Number.isFinite(cursorRaw) && cursorRaw >= 0 ? Math.floor(cursorRaw) : 0;
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 500) : 100;
      void options
        .readLog(sessionId, cursor, limit)
        .then((page) => respond(res, 200, { ok: true, ...page }))
        .catch((error) => respond(res, 500, { ok: false, error: String(error) }));
      return;
    }

    const notes = /^\/api\/sessions\/([^/]+)\/notes$/.exec(url.pathname);
    if (notes) {
      const sessionId = safeSegment(decodeURIComponent(notes[1] ?? ""));
      if (!sessionId) {
        respond(res, 400, { ok: false, error: "invalid path segment" });
        return;
      }
      if (req.method === "GET") {
        void options
          .readNotes(sessionId)
          .then((list) => respond(res, 200, { ok: true, notes: list }))
          .catch((error) => respond(res, 500, { ok: false, error: String(error) }));
        return;
      }
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 64 * 1024) {
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => {
          void (async () => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                stepId?: unknown;
                text?: unknown;
              };
              if (typeof body.stepId !== "string" || typeof body.text !== "string") {
                respond(res, 400, { ok: false, error: "stepId and text are required" });
                return;
              }
              await options.writeNote(sessionId, body.stepId, body.text);
              respond(res, 200, { ok: true });
            } catch (error) {
              respond(res, 400, { ok: false, error: String(error) });
            }
          })();
        });
        return;
      }
    }

    const sessionExport = /^\/api\/sessions\/([^/]+)\/export$/.exec(url.pathname);
    if (req.method === "GET" && sessionExport) {
      const sessionId = safeSegment(decodeURIComponent(sessionExport[1] ?? ""));
      if (!sessionId) {
        respond(res, 400, { ok: false, error: "invalid path segment" });
        return;
      }
      void options
        .exportArchive(sessionId)
        .then((zip) => {
          res.writeHead(200, {
            "content-type": "application/zip",
            "content-disposition": `attachment; filename="${sessionId}.zip"`,
          });
          res.end(zip);
        })
        .catch((error) => respond(res, 500, { ok: false, error: String(error) }));
      return;
    }

    const sessionDelete = /^\/api\/sessions\/([^/]+)$/.exec(url.pathname);
    if (req.method === "DELETE" && sessionDelete) {
      const sessionId = safeSegment(decodeURIComponent(sessionDelete[1] ?? ""));
      if (!sessionId) {
        respond(res, 400, { ok: false, error: "invalid path segment" });
        return;
      }
      void options
        .deleteSession(sessionId)
        .then(() => respond(res, 200, { ok: true }))
        .catch((error) => respond(res, 400, { ok: false, error: String(error) }));
      return;
    }

    const assetRead = /^\/api\/assets\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && assetRead) {
      const sessionId = safeSegment(decodeURIComponent(assetRead[1] ?? ""));
      const name = safeSegment(decodeURIComponent(assetRead[2] ?? ""));
      if (!sessionId || !name) {
        respond(res, 400, { ok: false, error: "invalid path segment" });
        return;
      }
      void options
        .readAsset(sessionId, name)
        .then((asset) => {
          if (!asset) {
            respond(res, 404, { ok: false, error: "asset not found" });
            return;
          }
          res.writeHead(200, { "content-type": MIME_BY_KIND[asset.kind] });
          res.end(asset.bytes);
        })
        .catch((error) => respond(res, 500, { ok: false, error: String(error) }));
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
              svg?: unknown;
              sessionId?: unknown;
            };
            if (typeof body.name !== "string") {
              respond(res, 400, { ok: false, error: "name is required" });
              return;
            }
            // Optional target session; empty string (or absent) means the live
            // session. Non-empty ids are path-traversal guarded in the writer.
            const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
            if (typeof body.dataUrl === "string") {
              const path = await options.saveImage(sessionId, body.name, body.dataUrl);
              respond(res, 200, { ok: true, path });
            } else if (typeof body.svg === "string") {
              const path = await options.saveSvg(sessionId, body.name, body.svg);
              respond(res, 200, { ok: true, path });
            } else {
              respond(res, 400, { ok: false, error: "provide either dataUrl (image) or svg (text)" });
            }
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

/** Path-segment hardening shared with `joinSafe`: rejects traversal/separators.
 *  Returns null when unsafe so the caller can answer 400. */
function safeSegment(value: string): string | null {
  return isTraversalSegment(value) ? null : value;
}

/** Browser CORS for the workbench (dev server :5173 or a static host). The
 *  HTTP surface is loopback-bound, so reflecting the requesting origin is
 *  acceptable — no remote client can reach it to abuse the grant. */
function applyCors(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse): void {
  const origin = req.headers.origin;
  res.setHeader("Access-Control-Allow-Origin", origin ?? "*");
  if (origin) res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "600");
}

function respond(res: import("node:http").ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}