/**
 * Session-event schemas — the ORDINARY audit trail written by local-server's
 * storage layer.
 *
 * These are deliberately INDEPENDENT of the WS protocol envelopes
 * (`@jx-baa/protocol`). The relay envelope is the transport shape between the
 * extension and the server; a session event is what gets persisted to disk.
 * They evolve separately: envelope changes must not reshape the stored log,
 * and the stored log must be parseable even after wire-format changes.
 *
 * Every event carries a `kind` discriminator + `ts`; the union `SessionEvent`
 * is the single accepted shape for one append-only JSONL line.
 */
import { z } from "zod";

/** ISO-8601 timestamp. Kept as a string so old-zod (no z.iso.datetime) can't break the schema. */
const ts = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "ts must be a parseable date");

/** Begin-of-session boundary event. `sessionId` mirrors the directory basename. */
const BeginSchema = z.object({
  kind: z.literal("session.begin"),
  ts,
  sessionId: z.string().min(1),
});

/** End-of-session boundary event. Written on graceful shutdown / SIGINT. */
const EndSchema = z.object({
  kind: z.literal("session.end"),
  ts,
});

/** Why a tool-invocation step began. `id` joins begin with end. */
const ToolBeginSchema = z.object({
  kind: z.literal("tool.begin"),
  ts,
  id: z.string(),
  tool: z.string(),
  /** Parameter digest (post-masking): what the call was acting on. */
  params: z.record(z.unknown()).default({}),
});

/** A tool-invocation step finished, carrying a structured outcome code. */
const ToolEndSchema = z.object({
  kind: z.literal("tool.end"),
  ts,
  id: z.string(),
  ok: z.boolean(),
  /** Structured result code / summary; error carries `code` + `message`. */
  outcome: z.unknown(),
});

/** Human arbitration / emergency-stop land. `reason` is a stable classification. */
const InterventionSchema = z.object({
  kind: z.literal("intervention"),
  ts,
  reason: z.enum(["user-opted-out", "kill-switch"]),
  tabId: z.number().int().optional(),
});

/** A page-side observation reported over the relay (e.g. transparency close). */
const PageSchema = z.object({
  kind: z.literal("page"),
  ts,
  type: z.string(),
  data: z.record(z.unknown()).default({}),
});

/** Generic relay lifecycle line kept for back-compat with the v0 shape. */
const RelaySchema = z.object({
  kind: z.literal("relay"),
  ts,
  state: z.enum(["connect", "disconnect"]),
});

const EventSchema = z.discriminatedUnion("kind", [
  BeginSchema,
  EndSchema,
  ToolBeginSchema,
  ToolEndSchema,
  InterventionSchema,
  PageSchema,
  RelaySchema,
]);

export type SessionEvent = z.infer<typeof EventSchema>;
export type ToolBeginEvent = z.infer<typeof ToolBeginSchema>;
export type ToolEndEvent = z.infer<typeof ToolEndSchema>;
export type InterventionEvent = z.infer<typeof InterventionSchema>;

/** Parse one JSONL line into a validated session event, or null if malformed. */
export function parseSessionEvent(line: string): SessionEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = EventSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}