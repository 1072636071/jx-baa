import { readFile, readdir } from "node:fs/promises";
import { basename, resolve } from "node:path";

export type AssetKind = "png" | "jpeg" | "svg";

export interface SessionMeta {
  /** Session directory basename, e.g. `20260902-101500-co-drive`. */
  id: string;
  createdAt: string;
}

export interface AssetInfo {
  name: string;
  kind: AssetKind;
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
      out.push({ id, createdAt: sessionStampToIso(id) });
    }
    // Newest first keeps the fresh "current run" session on top.
    out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return out;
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