import { describe, expect, it } from "vitest";
import { ConsoleEventLog, NetworkEventLog } from "../../src/kernel/observation-logs";

describe("ConsoleEventLog", () => {
  it("appends newest-last and honors limit", () => {
    const log = new ConsoleEventLog(10);
    log.add({ ts: 1, level: "log", text: "a" });
    log.add({ ts: 2, level: "error", text: "b" });
    log.add({ ts: 3, level: "warn", text: "c" });
    expect(log.list().map((e) => e.text)).toEqual(["a", "b", "c"]);
    expect(log.list(2).map((e) => e.text)).toEqual(["b", "c"]);
  });

  it("evicts beyond capacity and survives serialize/restore", () => {
    const log = new ConsoleEventLog(2);
    for (let i = 0; i < 5; i++) log.add({ ts: i, level: "log", text: `m${i}` });
    expect(log.serialize()).toEqual([
      { ts: 3, level: "log", text: "m3" },
      { ts: 4, level: "log", text: "m4" },
    ]);
    const restored = new ConsoleEventLog(2);
    restored.restore(log.serialize());
    expect(restored.list()).toEqual(log.list());
  });
});

describe("NetworkEventLog", () => {
  it("merges request/response/finish into one entry", () => {
    const log = new NetworkEventLog(10);
    log.onRequestWillBeSent({ requestId: "r1", request: { method: "GET", url: "http://x/a.json" }, ts: 1 });
    log.onResponseReceived({ requestId: "r1", status: 200, mimeType: "application/json" });
    log.onLoadingFinished("r1");
    expect(log.list()).toEqual([
      { requestId: "r1", method: "GET", url: "http://x/a.json", status: 200, mimeType: "application/json", ts: 1 },
    ]);
  });

  it("records loading failures", () => {
    const log = new NetworkEventLog(10);
    log.onRequestWillBeSent({ requestId: "r1", request: { method: "POST", url: "http://x/" }, ts: 1 });
    log.onLoadingFailed({ requestId: "r1", errorText: "net::ERR_CONNECTION_REFUSED", canceled: false });
    expect(log.list()[0]).toMatchObject({ error: "net::ERR_CONNECTION_REFUSED", status: null });
  });

  it("marks canceled redirects as canceled", () => {
    const log = new NetworkEventLog(10);
    log.onRequestWillBeSent({ requestId: "r1", request: { method: "GET", url: "http://x/" }, ts: 1 });
    log.onLoadingFailed({ requestId: "r1", errorText: "whatever", canceled: true });
    expect(log.list()[0]?.error).toBe("canceled");
  });

  it("omits in-flight requests", () => {
    const log = new NetworkEventLog(10);
    log.onRequestWillBeSent({ requestId: "pending", request: { method: "GET", url: "http://x/" }, ts: 1 });
    expect(log.list()).toEqual([]);
  });

  it("reuses the merge slot when a requestId repeats (redirects)", () => {
    const log = new NetworkEventLog(10);
    log.onRequestWillBeSent({ requestId: "r1", request: { method: "GET", url: "http://x/1" }, ts: 1 });
    log.onResponseReceived({ requestId: "r1", status: 301, mimeType: "text/html" });
    // Chrome reuses the requestId after a redirect.
    log.onRequestWillBeSent({ requestId: "r1", request: { method: "GET", url: "http://x/2" }, ts: 2 });
    log.onResponseReceived({ requestId: "r1", status: 200, mimeType: "text/html" });
    log.onLoadingFinished("r1");
    const entries = log.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ url: "http://x/2", status: 200 });
  });

  it("frees evicted slots so capacity is bounded", () => {
    const log = new NetworkEventLog(2);
    for (const [i, url] of ["a", "b", "c"].entries()) {
      log.onRequestWillBeSent({ requestId: `r${i}`, request: { method: "GET", url }, ts: i });
      log.onLoadingFinished(`r${i}`);
    }
    const entries = log.list();
    expect(entries.map((e) => e.url)).toEqual(["b", "c"]);
  });

  it("restores from serialized entries", () => {
    const log = new NetworkEventLog(10);
    log.onRequestWillBeSent({ requestId: "r1", request: { method: "GET", url: "http://x/" }, ts: 1 });
    log.onLoadingFinished("r1");
    const restored = new NetworkEventLog(10);
    restored.restore(log.serialize());
    expect(restored.list()).toEqual(log.list());
  });
});
