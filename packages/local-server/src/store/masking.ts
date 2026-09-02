/**
 * Sensitive-value masking, applied at the SERVER's write layer (M3 ticket 02).
 *
 * Design trade-off (intentional): masking runs as data crosses the storage
 * boundary, so ALREADY-WRITTEN logs are never retroactively redacted when the
 * denylist later grows. This is deliberate (PRD 补充说明): log contents reflect
 * the mask policy in force at write time.
 *
 * The denylist closes over a leaf key path; the WHOLE value of a matched leaf
 * is replaced by a placeholder. Hex-looking substrings are decoy-matched
 * anywhere in a string value (covers pairing codes / tokens / cookie values
 * that may not appear under an obviously-named key).
 */

/** Placeholder substituted for any matched sensitive value. */
export const REDACTED = "<redacted>";

/**
 * Leaf-key denylist (lowercased, substring-tolerant). A key's VALUE is masked
 * when the normalised key name CONTAINS one of these substrings — so compound
 * aliases like `githubToken` / `mainToken` are caught even though their exact
 * name is not listed. Over-matching (e.g. a value under `monkey`) is acceptable:
 * masking errs toward safety. Covers the ones the PRD names (pairing code,
 * access token, cookie header values) plus the obvious neighbours.
 */
const KEY_BLOCKLIST = [
  "pairingcode",
  "pairing",
  "paircode",
  "code",
  "token",
  "accesstoken",
  "refreshtoken",
  "authorization",
  "auth",
  "cookie",
  "cookies",
  "set-cookie",
  "cookieheader",
  "secret",
  "password",
  "passwd",
  "apikey",
  "api_key",
  "key",
  "credential",
  "credentials",
];

/** A contiguous run of hex (24+ chars) is treated as an opaque secret. */
const HEX_RUN = /[0-9a-f]{24,}/i;

/** Normalise a key name for matching: lowercase, drop everything non-alphanumeric. */
const normaliseKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Is this key path worth redacting? (whole matching value gets replaced). */
function isBlocked(keyPath: string[]): boolean {
  return keyPath.some((key) => {
    const token = normaliseKey(key);
    return KEY_BLOCKLIST.some((entry) => token.includes(entry));
  });
}

/** Recursively mask a value; returns a shallow copy with sensitive leaves replaced. */
export function maskSensitive<T>(value: T, keyPath: string[] = []): T {
  if (value === null || value === undefined) return value;

  const blocked = isBlocked(keyPath);

  if (typeof value === "string") {
    // Whole-value redaction: a blocked key, or any inline 24+ hex run, never
    // persists verbatim (decoy catch under an innocent key name).
    return (blocked || HEX_RUN.test(value) ? REDACTED : value) as T;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    // A numeric/boolean secret (e.g. a 6-digit pairing code) under a blocked key
    // is just as sensitive as a string one — redact it too.
    return (blocked ? REDACTED : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((element, i) => maskSensitive(element, [...keyPath, String(i)])) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = maskSensitive(child, [...keyPath, key]);
    }
    return out as T;
  }
  // Functions / symbols / bigint: mask them to be safe.
  return "value" as T;
}