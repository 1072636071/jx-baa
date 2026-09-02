import { readFile, readdir, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { type SessionEvent, parseSessionEvent } from "./events";
import { buildZip } from "./zip";

/** A human note attached to a timeline step. */
export interface SessionNote {
  stepId: string;
  text: string;
  ts: string;
}

export type AssetKind = "png" | "jpeg" | "svg";

export interface SessionMeta {
  /** Session directory basename, e.g. `20260902-101500-co-drive`. */
  id: string;
  createdAt: string;
  /** First / last event timestamps from the log (null when the log is empty). */
  begunAt: string | null;
  endedAt: string | null;
  eventCount: number;
  assetCount: number;
}

export interface AssetInfo {
  name: string;
  kind: AssetKind;
}

/** One page of a session's parsed event log. `cursor` is the next-line offset. */
export interface LogPage {
  events: SessionEvent[];
  /** Opaque cursor for the next page; null when no more events follow. */
  nextCursor: number | null;
}

const KIND_BY_EXT: Record<string, AssetKind> = {
  ".png": "png",
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".svg": "svg",
};

/** The single decoder for asset filenames → kind; both listing and reading use it. */
function kindOfName(name: string): AssetKind | undefined {
  const idx = name.toLowerCase().lastIndexOf(".");
  if (idx <= 0) return undefined;
  return KIND_BY_EXT[name.slice(idx).toLowerCase()];
}

/**
 * Read-only session index over `dataDir/sessions/*`. This is the storage layer
 * exposing its natural directory layout to the workbench's HTTP admin surface —
 * not a new process, not a new channel (M3 will make sessions first-class, but
 * the shape here is deliberately minimal for M2).
 *
 * File names are never trusted: every id / asset name is basename-clamped so a
 * request cannot escape the sessions directory (path-traversal guard).
 */
export class SessionIndex {
  constructor(private readonly sessionsDir: string) {}

  async listSessions(): Promise<SessionMeta[]> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(this.sessionsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: SessionMeta[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const id = basename(entry.name);
      const assets = await this.listAssets(id);
      const log = await this.readLogPage(id, 0, 10_000);
      const events = log.events;
      const first = events[0];
      const last = events[events.length - 1];
      out.push({
        id,
        createdAt: sessionStampToIso(id),
        begunAt: first?.ts ?? null,
        endedAt: last?.kind === "session.end" ? last.ts : null,
        eventCount: log.total,
        assetCount: assets.length,
      });
    }
    // Newest first keeps the fresh "current run" session on top.
    out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return out;
  }

  /**
   * Read a page of a session's parsed event log. `cursor` is a zero-based line
   * offset into the JSONL; `limit` caps the page size. Returns validated events
   * plus a `nextCursor` for continued paging (null when exhausted).
   */
  async readLogPage(sessionId: string, cursor = 0, limit = 100): Promise<LogPage & { total: number }> {
    const logPath = joinSafe(this.sessionsDir, sessionId, "event-log.jsonl");
    let raw: string;
    try {
      raw = await readFile(logPath, "utf8");
    } catch {
      return { events: [], nextCursor: null, total: 0 };
    }
    // Drop the terminal newline if present; trailing empty line is not an event.
    const lines = raw.endsWith("\n") ? raw.slice(0, -1).split("\n") : raw.split("\n");
    const total = lines.length;
    const events: SessionEvent[] = [];
    let scanned = Math.max(0, cursor);
    for (; scanned < total && events.length < limit; scanned++) {
      const ev = parseSessionEvent(lines[scanned]);
      if (ev) events.push(ev);
    }
    const nextCursor = scanned < total ? scanned : null;
    return { events, nextCursor, total };
  }

  async listAssets(sessionId: string): Promise<AssetInfo[]> {
    const assetDir = joinSafe(this.sessionsDir, sessionId, "assets");
    let names: string[];
    try {
      names = await readdir(assetDir);
    } catch {
      return [];
    }
    const out: AssetInfo[] = [];
    for (const name of names) {
      const kind = kindOfName(name);
      if (kind) {
        out.push({ name: basename(name), kind });
      }
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  async readAsset(sessionId: string, name: string): Promise<{ bytes: Buffer; kind: AssetKind } | null> {
    const safeName = basename(name);
    const kind = kindOfName(safeName);
    if (!kind) return null;
    try {
      const bytes = await readFile(joinSafe(this.sessionsDir, sessionId, "assets", safeName));
      return { bytes, kind };
    } catch {
      return null;
    }
  }

  /** Remove a whole session directory (log + assets). Guards against traversal. */
  async deleteSession(sessionId: string): Promise<void> {
    const dir = joinSafe(this.sessionsDir, sessionId);
    await rm(dir, { recursive: true, force: true });
  }

  /** Load all notes for a session (one JSONL line per note, append-only). */
  async readNotes(sessionId: string): Promise<SessionNote[]> {
    const path = joinSafe(this.sessionsDir, sessionId, "notes.jsonl");
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      return [];
    }
    const out: SessionNote[] = [];
    for (const line of raw.split("\n")) {
      if (!line) continue;
      try {
        const note = JSON.parse(line) as SessionNote;
        if (typeof note.stepId === "string" && typeof note.text === "string") out.push(note);
      } catch {
        // Skip malformed lines; previously-written notes are intact.
      }
    }
    return out;
  }

  /** Append a note for a session. `noteId` is caller-assigned (usually the step id). */
  async writeNote(sessionId: string, noteId: string, text: string): Promise<void> {
    const { appendFile } = await import("node:fs/promises");
    const path = joinSafe(this.sessionsDir, sessionId, "notes.jsonl");
    const line = JSON.stringify({ stepId: noteId, text, ts: new Date().toISOString() });
    await appendFile(path, `${line}\n`, "utf8");
  }

  /**
   * Package a session into a self-contained ZIP: event log + notes + every
   * asset under `assets/`, at zip paths `log.jsonl`, `notes.jsonl`, `assets/*`.
   */
  async exportArchive(sessionId: string): Promise<Buffer> {
    const entries: { name: string; data: Buffer }[] = [];
    const dir = joinSafe(this.sessionsDir, sessionId);
    const log = join(dir, "event-log.jsonl");
    try {
      entries.push({ name: "log.jsonl", data: await readFile(log) });
    } catch {
      entries.push({ name: "log.jsonl", data: Buffer.from("") });
    }
    const notesPath = join(dir, "notes.jsonl");
    try {
      entries.push({ name: "notes.jsonl", data: await readFile(notesPath) });
    } catch {
      entries.push({ name: "notes.jsonl", data: Buffer.from("") });
    }
    const assets = await this.listAssets(sessionId);
    for (const asset of assets) {
      const bytes = await this.readAsset(sessionId, asset.name);
      if (bytes) entries.push({ name: `assets/${asset.name}`, data: bytes.bytes });
    }
    return buildZip(entries);
  }
}

/** `YYYYMMDD-HHMMSS-...` → ISO timestamp (their local interpretation). */
function sessionStampToIso(id: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(id);
  if (!m) return id;
  const [, y, mo, d, h, mi, s] = m;
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).toISOString();
}

/**
 * Shared path-segment predicate: a single directory/file name is unsafe when it
 * can escape the current level — empty, dots, or contains a separator. Used by
 * the HTTP surface (`safeSegment` → 400) and the storage layer (`joinSafe`
 * skips such parts) so both layers agree on what is untrusted.
 */
export function isTraversalSegment(name: string): boolean {
  return name === "" || name === "." || name === ".." || name.includes("/") || name.includes("\\");
}

/** Clamp a relative path into the base dir, rejecting any traversal. */
function joinSafe(base: string, ...parts: string[]): string {
  const safe: string[] = [];
  for (const part of parts) {
    const b = basename(part);
    if (isTraversalSegment(b)) {
      // Only the last nested segments are clamped to a single name; intermediate
      // dirs (like "assets") are fixed structural parts, never user-controlled.
      continue;
    }
    safe.push(b);
  }
  const result = resolve(base, ...safe);
  const baseResolved = resolve(base);
  if (!result.startsWith(baseResolved)) {
    throw new Error(`unsafe path: ${parts.join("/")}`);
  }
  return result;
}