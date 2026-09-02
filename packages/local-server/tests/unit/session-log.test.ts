import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseSessionEvent } from "../../src/store/events";
import { SessionLog, writeSessionAsset } from "../../src/store/session-log";

const tmpDirs: string[] = [];

async function freshSession(): Promise<{ session: SessionLog; base: string }> {
  const base = await mkdtemp(join(tmpdir(), "jxbaa-test-"));
  tmpDirs.push(base);
  await writeFile(join(base, ".keep"), "");
  const session = await SessionLog.create(base);
  return { session, base };
}

async function readEvents(session: SessionLog): Promise<ReturnType<typeof parseSessionEvent>[]> {
  const raw = await readFile(join(session.dir, "event-log.jsonl"), "utf8");
  return raw.split("\n").filter(Boolean).map(parseSessionEvent);
}

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("SessionLog", () => {
  it("writes a typed begin/end boundary pair per invocation", async () => {
    const { session } = await freshSession();
    await session.write({ kind: "session.begin", ts: "2026-09-02T10:00:00.000Z", sessionId: session.id });
    await session.write({ kind: "tool.begin", ts: "2026-09-02T10:00:00.000Z", id: "1", tool: "browser_navigate", params: {} });
    await session.write({ kind: "tool.end", ts: "2026-09-02T10:00:01.000Z", id: "1", ok: true, outcome: {} });
    const events = await readEvents(session);
    expect(events.map((e) => e?.kind)).toEqual(["session.begin", "tool.begin", "tool.end"]);
  });

  it("recovers cleanly when a previous line is torn (crash mid-append)", async () => {
    const { session } = await freshSession();
    const good = JSON.stringify({ kind: "session.begin", ts: "2026-09-02T10:00:00.000Z", sessionId: session.id });
    await writeFile(join(session.dir, "event-log.jsonl"), `${good}\n{"kind":"tool.begin","ts":"`, "utf8");
    // Only the intact line parses; the torn remainder is dropped, prior line survives.
    const events = await readEvents(session);
    expect(events.filter((e) => e !== null).map((e) => e?.kind)).toEqual(["session.begin"]);
  });

  it("writes assets into the session dir", async () => {
    const { session } = await freshSession();
    const path = await session.saveAsset("shot.png", Buffer.from("png"));
    const names = await readdir(join(session.dir, "assets"));
    expect(names).toContain("shot.png");
    expect((await readFile(path)).toString()).toBe("png");
  });
});

describe("writeSessionAsset", () => {
  it("targets a historical session subdir", async () => {
    const { session } = await freshSession();
    const path = await writeSessionAsset(session.dir, "20260101-000000-hist", "a.svg", Buffer.from("s"));
    expect(path).toContain(join("20260101-000000-hist", "assets", "a.svg"));
  });

  it("rejects a traversal session id", async () => {
    const { session } = await freshSession();
    await expect(writeSessionAsset(session.dir, "../evil", "a.svg", Buffer.from("s"))).rejects.toThrow(/unsafe/);
  });
});