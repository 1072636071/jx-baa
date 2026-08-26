import { describe, expect, it } from "vitest";
import { RingBuffer } from "../../src/kernel/ring-buffer";

describe("RingBuffer", () => {
  it("keeps insertion order while under capacity", () => {
    const rb = new RingBuffer<number>(3);
    rb.push(1);
    rb.push(2);
    expect(rb.toArray()).toEqual([1, 2]);
    expect(rb.size).toBe(2);
  });

  it("evicts oldest entries beyond capacity", () => {
    const rb = new RingBuffer<number>(3);
    for (const n of [1, 2, 3, 4, 5]) rb.push(n);
    expect(rb.toArray()).toEqual([3, 4, 5]);
    expect(rb.size).toBe(3);
  });

  it("returns the evicted item so callers can release derived state", () => {
    const rb = new RingBuffer<string>(2);
    expect(rb.push("a")).toBeUndefined();
    expect(rb.push("b")).toBeUndefined();
    expect(rb.push("c")).toBe("a");
    expect(rb.push("d")).toBe("b");
    expect(rb.toArray()).toEqual(["c", "d"]);
  });

  it("clears and restores", () => {
    const rb = new RingBuffer<string>(2);
    rb.push("a");
    rb.restore(["x", "y", "z"]);
    expect(rb.toArray()).toEqual(["y", "z"]);
    rb.clear();
    expect(rb.size).toBe(0);
  });

  it("rejects non-positive capacity", () => {
    expect(() => new RingBuffer(0)).toThrow();
  });
});
