import { describe, expect, it } from "vitest";
import { parseSessionEvent } from "../../src/store/events";

describe("parseSessionEvent", () => {
  it("accepts a well-formed session.begin", () => {
    const line = JSON.stringify({ kind: "session.begin", ts: "2026-09-02T10:00:00.000Z", sessionId: "x" });
    expect(parseSessionEvent(line)?.kind).toBe("session.begin");
  });

  it("accepts session.end", () => {
    const line = JSON.stringify({ kind: "session.end", ts: "2026-09-02T10:00:01.000Z" });
    expect(parseSessionEvent(line)?.kind).toBe("session.end");
  });

  it("pairs a tool begin/end by id", () => {
    const begin = parseSessionEvent(
      JSON.stringify({ kind: "tool.begin", ts: "2026-09-02T10:00:00.000Z", id: "a", tool: "browser_navigate", params: {} }),
    );
    const end = parseSessionEvent(
      JSON.stringify({ kind: "tool.end", ts: "2026-09-02T10:00:01.000Z", id: "a", ok: true, outcome: { url: "x" } }),
    );
    expect(begin?.kind).toBe("tool.begin");
    expect(end?.kind).toBe("tool.end");
    if (begin?.kind !== "tool.begin" || end?.kind !== "tool.end") return;
    expect(begin.id).toBe(end.id);
    expect(begin.tool).toBe("browser_navigate");
    expect(end.ok).toBe(true);
  });

  it("accepts an intervention event", () => {
    const line = JSON.stringify({ kind: "intervention", ts: "2026-09-02T10:00:00.000Z", reason: "user-opted-out" });
    expect(parseSessionEvent(line)?.kind).toBe("intervention");
  });

  it("rejects a malformed line", () => {
    expect(parseSessionEvent("not json")).toBeNull();
  });

  it("rejects an event carrying a WS-envelope-only field (no kind)", () => {
    expect(parseSessionEvent(JSON.stringify({ v: 1, type: "tool_req", tool: "browser_navigate" }))).toBeNull();
  });

  it("rejects an intervention with an unknown reason", () => {
    const line = JSON.stringify({ kind: "intervention", ts: "2026-09-02T10:00:00.000Z", reason: "mystery" });
    expect(parseSessionEvent(line)).toBeNull();
  });
});