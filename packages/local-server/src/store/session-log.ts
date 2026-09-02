import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isTraversalSegment } from "./session-index";

/**
 * One co-driving session per server run (v0): `sessions/<stamp>/event-log.jsonl`
 * plus binary artifacts under `assets/`. Sessions become first-class entities in M3.
 */
export class SessionLog {
  private constructor(readonly dir: string) {}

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
    return new SessionLog(dir);
  }

  async event(kind: string, payload: Record<string, unknown>): Promise<void> {
    const line = JSON.stringify({ ts: new Date().toISOString(), kind, ...payload });
    await appendFile(join(this.dir, "event-log.jsonl"), `${line}\n`, "utf8");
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
