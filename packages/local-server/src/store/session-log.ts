import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * One co-driving session per server run (v0): `sessions/<stamp>/event-log.jsonl`
 * plus binary artifacts under `assets/`. Sessions become first-class entities in M3.
 */
export class SessionLog {
  private constructor(readonly dir: string) {}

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
    const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = join(this.dir, "assets", safe);
    await writeFile(path, bytes);
    return path;
  }
}
