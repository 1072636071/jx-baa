import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { SessionIndex } from "../../src/store/session-index";

const tmpDirs: string[] = [];

async function freshIndex(): Promise<{ index: SessionIndex; sessions: string }> {
  const root = await mkdtemp(join(tmpdir(), "jxbaa-idx-"));
  const sessions = join(root, "sessions");
  // Don't create sessions dir yet; SessionIndex tolerates absence.
  tmpDirs.push(root);
  return { index: new SessionIndex(sessions), sessions };
}

async function seed(sessions: string, id: string, lines: string[], assets: string[] = []): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  const dir = join(sessions, id);
  await mkdir(join(dir, "assets"), { recursive: true });
  await writeFile(join(dir, "event-log.jsonl"), `${lines.join("\n")}\n`, "utf8");
  for (const a of assets) {
    await writeFile(join(dir, "assets", a), "x");
  }
}

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("SessionIndex", () => {
  it("reports event/asset counts and boundary timestamps in listSessions", async () => {
    const { index, sessions } = await freshIndex();
    await seed(
      sessions,
      "20260902-101500-co-drive",
      [
        JSON.stringify({ kind: "session.begin", ts: "2026-09-02T10:15:00.000Z", sessionId: "x" }),
        JSON.stringify({ kind: "tool.begin", ts: "2026-09-02T10:15:01.000Z", id: "1", tool: "browser_navigate", params: {} }),
        JSON.stringify({ kind: "tool.end", ts: "2026-09-02T10:15:02.000Z", id: "1", ok: true, outcome: {} }),
        JSON.stringify({ kind: "session.end", ts: "2026-09-02T10:15:03.000Z" }),
      ],
      ["shot.png", "a.svg"],
    );
    const meta = await index.listSessions();
    expect(meta[0]).toMatchObject({
      id: "20260902-101500-co-drive",
      begunAt: "2026-09-02T10:15:00.000Z",
      endedAt: "2026-09-02T10:15:03.000Z",
      eventCount: 4,
      assetCount: 2,
    });
  });

  it("pages a log by cursor without dropping validated events", async () => {
    const { index, sessions } = await freshIndex();
    const lines = [
      JSON.stringify({ kind: "session.begin", ts: "2026-09-02T10:15:00.000Z", sessionId: "x" }),
      JSON.stringify({ kind: "tool.begin", ts: "2026-09-02T10:15:01.000Z", id: "1", tool: "browser_navigate", params: {} }),
      JSON.stringify({ kind: "tool.end", ts: "2026-09-02T10:15:02.000Z", id: "1", ok: true, outcome: {} }),
    ];
    await seed(sessions, "s1", lines);
    const page1 = await index.readLogPage("s1", 0, 2);
    expect(page1.events.map((e) => e.kind)).toEqual(["session.begin", "tool.begin"]);
    expect(page1.nextCursor).toBe(2);
    const page2 = await index.readLogPage("s1", page1.nextCursor ?? 0, 2);
    expect(page2.events.map((e) => e.kind)).toEqual(["tool.end"]);
    expect(page2.nextCursor).toBeNull();
  });

  it("returns an empty page for a missing session", async () => {
    const { index } = await freshIndex();
    const page = await index.readLogPage("nope", 0, 10);
    expect(page.events).toEqual([]);
    expect(page.total).toBe(0);
  });

  it("deletes a whole session dir", async () => {
    const { index, sessions } = await freshIndex();
    await seed(sessions, "s1", [], ["shot.png"]);
    await index.deleteSession("s1");
    const { readdir } = await import("node:fs/promises");
    expect(await readdir(sessions)).toEqual([]);
  });

  it("exportArchive zips log + notes + assets into a readable archive", async () => {
    const { index, sessions } = await freshIndex();
    const lines = [
      JSON.stringify({ kind: "session.begin", ts: "2026-09-02T10:15:00.000Z", sessionId: "s1" }),
      JSON.stringify({ kind: "tool.begin", ts: "2026-09-02T10:15:01.000Z", id: "1", tool: "browser_screenshot", params: {} }),
    ];
    await seed(sessions, "s1", lines, ["shot.png"]);
    await index.writeNote("s1", "1", "I took over here");
    // Asset content differs from default "x" so the round-trip is meaningful.
    await writeFile(join(sessions, "s1", "assets", "shot.png"), Buffer.from("PNGDATA"), "utf8");

    const zip = await index.exportArchive("s1");
    const entries = readZip(zip).map((e) => ({ ...e, text: e.data.toString("utf8") }));
    const byName = new Map(entries.map((e) => [e.name, e.text]));
    expect(byName.get("log.jsonl")).toBe(`${lines.join("\n")}\n`);
    expect(byName.get("notes.jsonl")).toContain("I took over here");
    expect(byName.get("assets/shot.png")).toBe("PNGDATA");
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