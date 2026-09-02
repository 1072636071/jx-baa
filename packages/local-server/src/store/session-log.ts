import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SessionEvent } from "./events";
import { isTraversalSegment } from "./session-index";

/**
 * One co-driving session per server run: `sessions/<stamp>/event-log.jsonl`
 * (append-only, line-level atomic) plus binary artifacts under `assets/`.
 * This is the M3 "first-class session": a validated typed event stream whose
 * shape is independent of the WS protocol envelopes (see events.ts).
 */
export class SessionLog {
  private constructor(
    readonly dir: string,
    readonly id: string,
  ) {}

  /** The `sessions/` parent directory that holds every session (incl. this one). */
  get sessionsBase(): string {
    return resolve(this.dir, "..");
  }

  static async create(dataDir: string): Promise<SessionLog> {
    const now = new Date();
    const pad = (n: number): string => String(n).padStart(2, "0");
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const dir = resolve(dataDir, "sessions", `${stamp}-co-drive`);
    await mkdir(resolve(dir, "assets"), { recursive: true });
    return new SessionLog(dir, `${stamp}-co-drive`);
  }

  /**
   * Append a session event as one JSONL line. Appends are line-level atomic:
   * `appendFile` either appends fully or not at all on crash, so a torn write
   * never corrupts a previously-persisted line. Callers pass a fully formed
   * event (post-masking by the write layer).
   */
  async write(event: SessionEvent): Promise<void> {
    await appendFile(join(this.dir, "event-log.jsonl"), `${JSON.stringify(event)}\n`, "utf8");
  }

  async saveAsset(name: string, bytes: Buffer): Promise<string> {
    return writeSessionAsset(this.dir, "", name, bytes);
  }
}

/**
 * Write an asset into a session's `assets/` dir. `sessionId` selects the target
 * session by its `sessions/` subdirectory; an empty id targets `liveDir` itself.
 * The id is path-traversal guarded; the name is clamped to a safe filename.
 */
export async function writeSessionAsset(
  liveDir: string,
  sessionId: string,
  name: string,
  bytes: Buffer,
): Promise<string> {
  if (sessionId !== "" && isTraversalSegment(sessionId)) {
    throw new Error(`unsafe session id: ${sessionId}`);
  }
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const dir = sessionId === "" ? liveDir : resolve(liveDir, "..", sessionId);
  await mkdir(resolve(dir, "assets"), { recursive: true });
  const path = join(dir, "assets", safe);
  await writeFile(path, bytes);
  return path;
}
