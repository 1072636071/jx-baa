import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { DATA_DIR, FIXTURE_URL, RELAY_PORT, type TestWorld, expect, test } from "./fixtures";

/** A fixed drive of the real MCP stdio channel + real extension kernel. */
async function driveFixedSequence(world: TestWorld): Promise<void> {
  const nav = await world.driver.callTool("browser_navigate", { url: FIXTURE_URL });
  expect(nav.ok, JSON.stringify(nav)).toBe(true);
  await new Promise((r) => setTimeout(r, 400));
  const shot = await world.driver.callTool("browser_screenshot", {});
  expect(shot.ok, JSON.stringify(shot)).toBe(true);
  await new Promise((r) => setTimeout(r, 400));
}

interface LoggedEvent {
  kind: string;
  id?: string;
  tool?: string;
}

/** Read the live session's JSONL as validated-agnostic raw objects. */
async function readLiveLog(): Promise<LoggedEvent[]> {
  const sessions = await readdir(join(DATA_DIR, "sessions"));
  expect(sessions.length, "one live session").toBe(1);
  const raw = await readFile(join(DATA_DIR, "sessions", sessions[0], "event-log.jsonl"), "utf8");
  return raw
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LoggedEvent);
}

/** The live session id as the admin surface reports it (newest first). */
async function liveSessionId(): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${RELAY_PORT}/api/sessions`);
  const body = (await res.json()) as { sessions: { id: string }[] };
  return body.sessions[0]?.id ?? "";
}

test.describe.serial("M3 — session log is a first-class artifact, export is a real zip", () => {
  test("tool sequence lands as typed begin/end pairs in the JSONL", async ({ world }) => {
    // The worker world shares one session log with the m1 suite, so scope the
    // assertion to the events *this test* appends (delta from the current tail).
    const before = (await readLiveLog()).length;
    await driveFixedSequence(world);
    const events = (await readLiveLog()).slice(before);

    // A typed begin boundary opens the whole run (main.ts writes it once).
    expect(((await readLiveLog()) as LoggedEvent[])[0]?.kind).toBe("session.begin");

    // relay bookkeeping may interleave, so assert the *tool* narrative strictly.
    const tools = events.filter((e) => e.kind === "tool.begin" || e.kind === "tool.end");
    expect(tools.map((e) => e.kind)).toEqual(["tool.begin", "tool.end", "tool.begin", "tool.end"]);
    expect(tools.filter((e) => e.kind === "tool.begin").map((e) => e.tool)).toEqual([
      "browser_navigate",
      "browser_screenshot",
    ]);

    // Each begin's id is closed by the matching end (no dangling step).
    for (let i = 0; i < tools.length; i += 2) {
      expect(tools[i]?.id).toBe(tools[i + 1]?.id);
    }
  });

  test("sensitive params are masked in the JSONL at the write layer", async ({ world }) => {
    // browser_snapshot accepts passthrough params (unlike navigate's strict
    // schema), so it carries a token-like field that must never reach disk.
    const res = await world.driver.callTool("browser_snapshot", {
      cookieHeader: "session=topsecret-token-abcdef1234567890abcdef",
    });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    await new Promise((r) => setTimeout(r, 400));
    const events = await readLiveLog();
    const raw = events.map((e) => JSON.stringify(e)).join("\n");
    expect(raw).not.toContain("topsecret-token");
    expect(raw).toContain("<redacted>");
  });

  test("export endpoint returns a zip with log + notes + seeded asset", async ({ world }) => {
    // Guarantee at least one asset lands in the live session via the real HTTP
    // upload path, independent of where browser_screenshot stashes its PNG.
    const sessionId = await liveSessionId();
    const up = await fetch(`http://127.0.0.1:${RELAY_PORT}/api/assets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "mark.svg", svg: "<svg xmlns='http://www.w3.org/2000/svg'/>", sessionId }),
    });
    expect(up.ok, JSON.stringify(await up.json().catch(() => ({})))).toBe(true);

    const res = await fetch(`http://127.0.0.1:${RELAY_PORT}/api/sessions/${sessionId}/export`);
    expect(res.ok, `export returned ${res.status}`).toBe(true);
    expect(res.headers.get("content-type")).toContain("application/zip");
    const zip = Buffer.from(await res.arrayBuffer());

    const byName = new Map(readZip(zip).map((e) => [e.name, e.data.toString("utf8")]));
    // log.jsonl carries the session narrative (defined by the drive in the sibling test).
    expect(byName.get("log.jsonl")).toContain("session.begin");
    expect(byName.get("assets/mark.svg")).toBe("<svg xmlns='http://www.w3.org/2000/svg'/>");
    // notes.jsonl exists (possibly empty) so the archive is complete.
    expect(byName.has("notes.jsonl")).toBe(true);
  });
});

/** Minimal deflate-aware ZIP reader used only to assert export output is real. */
function readZip(zip: Buffer): { name: string; data: Buffer }[] {
  const out: { name: string; data: Buffer }[] = [];
  let off = 0;
  while (off + 30 <= zip.length) {
    const sig = zip.readUInt32LE(off);
    if (sig !== 0x04034b50) break; // no more local file headers
    const method = zip.readUInt16LE(off + 8);
    const compSize = zip.readUInt32LE(off + 18);
    const uncompSize = zip.readUInt32LE(off + 22);
    const nameLen = zip.readUInt16LE(off + 26);
    const extraLen = zip.readUInt16LE(off + 28);
    const name = zip.subarray(off + 30, off + 30 + nameLen).toString("utf8");
    const start = off + 30 + nameLen + extraLen;
    const compressed = zip.subarray(start, start + compSize);
    const data = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed);
    if (data.length !== uncompSize) throw new Error(`uncompressed size mismatch for ${name}`);
    out.push({ name, data });
    off = start + compSize;
  }
  return out;
}