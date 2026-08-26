export type AssetUploader = (name: string, dataUrl: string) => Promise<string>;

/** Upload a base64 image asset to the local server's /api/assets endpoint. */
export async function uploadAsset(base: string, name: string, dataUrl: string): Promise<string> {
  const response = await fetch(`${base}/api/assets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, dataUrl }),
  });
  const body = (await response.json()) as { ok: boolean; path?: string; error?: string };
  if (!response.ok || !body.ok || typeof body.path !== "string") {
    throw new Error(body.error ?? `asset upload failed (${response.status})`);
  }
  return body.path;
}

/** Derive the HTTP admin origin from the relay WS URL. */
export function httpAdminBase(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    return u.origin;
  } catch {
    return "http://127.0.0.1:8944";
  }
}
