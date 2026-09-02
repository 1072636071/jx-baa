/**
 * Typed client for the local-server HTTP admin surface + asset serving.
 * Kept deliberately thin — it just shapes the REST calls the workbench
 * makes; the contract lives in packages/local-server/src/http-admin.ts.
 */

export interface SessionMeta {
  /** Directory basename, e.g. `20260902-101500-co-drive`. */
  id: string;
  createdAt: string;
  begunAt: string | null;
  endedAt: string | null;
  eventCount: number;
  assetCount: number;
}

export type AssetKind = "png" | "jpeg" | "svg";

export interface AssetInfo {
  name: string;
  kind: AssetKind;
}

/** One validated session event (mirror of the server's storage schema). */
export interface SessionEvent {
  kind: string;
  ts: string;
  [key: string]: unknown;
}

export interface LogPage {
  events: SessionEvent[];
  nextCursor: number | null;
  total: number;
}

export class HttpApi {
  constructor(private readonly base: string) {}

  /** Normalise config field to a trailing-slash-less origin. */
  static fromConfig(value: string): HttpApi {
    return new HttpApi(value.replace(/\/+$/, ""));
  }

  async listSessions(): Promise<SessionMeta[]> {
    const res = await fetch(`${this.base}/api/sessions`);
    if (!res.ok) throw new Error(`sessions returned ${res.status}`);
    const body = (await res.json()) as { sessions: SessionMeta[] };
    return body.sessions ?? [];
  }

  async listAssets(sessionId: string): Promise<AssetInfo[]> {
    const res = await fetch(`${this.base}/api/sessions/${encodeURIComponent(sessionId)}/assets`);
    if (!res.ok) throw new Error(`assets returned ${res.status}`);
    const body = (await res.json()) as { assets: AssetInfo[] };
    return body.assets ?? [];
  }

  /** Browser-loadable URL for an asset (thumbnails in the capture wall). */
  assetUrl(sessionId: string, name: string): string {
    return `${this.base}/api/assets/${encodeURIComponent(sessionId)}/${encodeURIComponent(name)}`;
  }

  /** Fetch an asset (PNG) as a self-contained data URL so the canvas base
   *  image and the exported SVG stay embeddable regardless of origin. */
  async fetchAssetDataUrl(sessionId: string, name: string): Promise<string> {
    const res = await fetch(this.assetUrl(sessionId, name));
    if (!res.ok) throw new Error(`asset ${name} returned ${res.status}`);
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error(`failed to read ${name}`));
      reader.readAsDataURL(blob);
    });
  }

  /** Upload a PNG/JPEG data URL via the existing asset endpoint. */
  uploadImage(name: string, dataUrl: string, sessionId?: string): Promise<string> {
    return this.postAsset({ name, dataUrl, sessionId });
  }

  /** Upload editable SVG text via the existing asset endpoint. */
  uploadSvg(name: string, svg: string, sessionId?: string): Promise<string> {
    return this.postAsset({ name, svg, sessionId });
  }

  /** Fetch an asset as raw text (used to reopen an editable SVG). */
  async fetchAssetText(sessionId: string, name: string): Promise<string> {
    const res = await fetch(this.assetUrl(sessionId, name));
    if (!res.ok) throw new Error(`asset ${name} returned ${res.status}`);
    return res.text();
  }

  /** Read a page of a session's event log (validated). */
  async readLog(sessionId: string, cursor = 0, limit = 200): Promise<LogPage> {
    const q = new URLSearchParams({ cursor: String(cursor), limit: String(limit) });
    const res = await fetch(`${this.base}/api/sessions/${encodeURIComponent(sessionId)}/log?${q}`);
    if (!res.ok) throw new Error(`log returned ${res.status}`);
    const body = (await res.json()) as { ok: true; events: SessionEvent[]; nextCursor: number | null; total: number };
    return { events: body.events ?? [], nextCursor: body.nextCursor ?? null, total: body.total ?? 0 };
  }

  /**
   * Download a session's self-contained ZIP archive (log + notes + assets).
   * Resolves once the download has been triggered; throws with the HTTP status
   * on a failed export so the caller can surface a readable error.
   */
  async exportZip(sessionId: string, fallbackName = `${sessionId}.zip`): Promise<void> {
    const res = await fetch(`${this.base}/api/sessions/${encodeURIComponent(sessionId)}/export`);
    if (!res.ok) throw new Error(`session export returned ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /** Delete a session directory (log + assets). */
  async deleteSession(sessionId: string): Promise<void> {
    const res = await fetch(`${this.base}/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(`delete session returned ${res.status}`);
  }

  /** Read all human notes for a session. */
  async readNotes(sessionId: string): Promise<{ stepId: string; text: string; ts: string }[]> {
    const res = await fetch(`${this.base}/api/sessions/${encodeURIComponent(sessionId)}/notes`);
    if (!res.ok) throw new Error(`notes returned ${res.status}`);
    const body = (await res.json()) as { notes: { stepId: string; text: string; ts: string }[] };
    return body.notes ?? [];
  }

  /** Append a human note to a session step. */
  async writeNote(sessionId: string, stepId: string, text: string): Promise<void> {
    const res = await fetch(`${this.base}/api/sessions/${encodeURIComponent(sessionId)}/notes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stepId, text }),
    });
    if (!res.ok) throw new Error(`note returned ${res.status}`);
  }

  private async postAsset(payload: { name: string; dataUrl?: string; svg?: string; sessionId?: string }): Promise<string> {
    const res = await fetch(`${this.base}/api/assets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
    if (!res.ok || typeof body.path !== "string") {
      throw new Error(body.error || `asset upload returned ${res.status}`);
    }
    return body.path;
  }
}