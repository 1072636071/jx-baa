import { describe, expect, it } from "vitest";
import { REDACTED, maskSensitive } from "../../src/store/masking";

describe("maskSensitive", () => {
  it("redacts a value under a blocked key", () => {
    expect(maskSensitive({ token: "abc123" })).toEqual({ token: REDACTED });
  });

  it("redacts deep-nested blocked keys", () => {
    expect(maskSensitive({ auth: { cookie: "sid=1" } })).toEqual({ auth: { cookie: REDACTED } });
  });

  it("keeps non-blocked keys intact", () => {
    expect(maskSensitive({ url: "https://example.com", title: "hi" })).toEqual({
      url: "https://example.com",
      title: "hi",
    });
  });

  it("redacts a long hex run even under an innocent key (decoy)", () => {
    expect(maskSensitive({ url: "https://x/" + "a1234567890abcdef1234567890abcdefg" })).toEqual({
      url: REDACTED,
    });
  });

  it("redacts blocked keys inside arrays", () => {
    expect(maskSensitive([{ token: "x" }, { name: "y" }])).toEqual([{ token: REDACTED }, { name: "y" }]);
  });

  it("redacts compound/aliased key names (substring match), e.g. githubToken", () => {
    expect(maskSensitive({ githubToken: "ghp_short", mainToken: "abc", cookies: "sid=1" })).toEqual({
      githubToken: REDACTED,
      mainToken: REDACTED,
      cookies: REDACTED,
    });
  });

  it("still masks short non-hex secrets under a compound key (the substring gap)", () => {
    // A short token that is not a 24+ hex run must still be masked under a
    // compound key — the case that exact-match misses.
    expect(maskSensitive({ apiToken: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" })).toEqual({
      apiToken: REDACTED,
    });
  });

  it("redacts numeric/boolean secrets under a blocked key", () => {
    // A 6-digit numeric pairing code is a classic secret — it must not persist.
    expect(maskSensitive({ pairingCode: 123456, cookie: true })).toEqual({
      pairingCode: REDACTED,
      cookie: REDACTED,
    });
    expect(maskSensitive({ count: 5 })).toEqual({ count: 5 });
  });

  it("handles null/undefined values without throwing", () => {
    expect(maskSensitive(null)).toBeNull();
    expect(maskSensitive(undefined)).toBeUndefined();
    expect(maskSensitive({ a: null })).toEqual({ a: null });
  });
});