import { z } from "zod";

/** Wire format version. Bump on breaking envelope changes. */
export const PROTOCOL_VERSION = 1 as const;
/** Server build identity reported during handshake. */
export const SERVER_VERSION = "0.0.1";

const V = z.literal(PROTOCOL_VERSION);

// ---------------------------------------------------------------------------
// Handshake
// ---------------------------------------------------------------------------

export const HelloPairingSchema = z.object({
  v: V,
  type: z.literal("hello"),
  auth: z.object({ kind: z.literal("pairing"), code: z.string().min(4).max(12) }),
});

export const HelloTokenSchema = z.object({
  v: V,
  type: z.literal("hello"),
  auth: z.object({ kind: z.literal("token"), token: z.string().min(16) }),
});

export const HelloSchema = z.union([HelloPairingSchema, HelloTokenSchema]);
export type Hello = z.infer<typeof HelloSchema>;

export const HelloOkSchema = z.object({
  v: V,
  type: z.literal("hello_ok"),
  token: z.string().min(16),
  serverVersion: z.string(),
});
export type HelloOk = z.infer<typeof HelloOkSchema>;

export const HelloErrSchema = z.object({
  v: V,
  type: z.literal("hello_err"),
  reason: z.string(),
});
export type HelloErr = z.infer<typeof HelloErrSchema>;

/** Application-level heartbeat (browsers cannot send WS ping frames). */
export const PingSchema = z.object({ v: V, type: z.literal("ping"), ts: z.number() });
export const PongSchema = z.object({ v: V, type: z.literal("pong"), ts: z.number() });

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export const TOOL_NAMES = [
  "browser_navigate",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_screenshot",
  "browser_console_messages",
  "browser_network_log",
  "browser_tabs",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];
export const ToolNameSchema = z.enum(TOOL_NAMES);

// --- per-tool params -------------------------------------------------------

export const NavigateParamsSchema = z.object({ url: z.string().min(1) });
export type NavigateParams = z.infer<typeof NavigateParamsSchema>;

export const SnapshotParamsSchema = z.object({}).passthrough();

export const ClickParamsSchema = z
  .object({ elementId: z.string().optional(), x: z.number().optional(), y: z.number().optional() })
  .passthrough();

export const TypeParamsSchema = z
  .object({ text: z.string(), elementId: z.string().optional(), submit: z.boolean().optional() })
  .passthrough();

export const ScreenshotParamsSchema = z
  .object({ fullPage: z.boolean().optional(), elementId: z.string().optional() })
  .passthrough();

export const ConsoleMessagesParamsSchema = z.object({}).passthrough();

export const NetworkLogParamsSchema = z.object({}).passthrough();

export const TabsActionSchema = z.enum(["list", "select", "new", "close"]);
export const TabsParamsSchema = z.object({
  action: TabsActionSchema,
  tabId: z.number().int().optional(),
  url: z.string().optional(),
});
export type TabsParams = z.infer<typeof TabsParamsSchema>;

/**
 * Single source of truth for tool descriptions + param shapes.
 * local-server feeds these into MCP registration; the extension validates
 * incoming requests against the same shapes.
 */
export const TOOL_CATALOG = {
  browser_navigate: {
    description: "Navigate the active tab (or open a new one) to a URL.",
    params: NavigateParamsSchema,
  },
  browser_snapshot: {
    description: "Read an accessibility-tree snapshot of the active page. (Kernel milestone.)",
    params: SnapshotParamsSchema,
  },
  browser_click: {
    description: "Click a page element by id or coordinates. (Kernel milestone.)",
    params: ClickParamsSchema,
  },
  browser_type: {
    description: "Type text into a page element. (Kernel milestone.)",
    params: TypeParamsSchema,
  },
  browser_screenshot: {
    description: "Capture a screenshot (viewport today; full-page/element lands with the kernel).",
    params: ScreenshotParamsSchema,
  },
  browser_console_messages: {
    description: "Read recent console messages of the active page. (Kernel milestone.)",
    params: ConsoleMessagesParamsSchema,
  },
  browser_network_log: {
    description: "Read observed network requests for the active page. (Kernel milestone.)",
    params: NetworkLogParamsSchema,
  },
  browser_tabs: {
    description: "List / select / open / close tabs.",
    params: TabsParamsSchema,
  },
} as const satisfies Record<ToolName, { description: string; params: z.ZodTypeAny }>;

// --- envelopes -------------------------------------------------------------

export const ToolRequestSchema = z.object({
  v: V,
  type: z.literal("tool_req"),
  id: z.string().min(1),
  tool: ToolNameSchema,
  params: z.record(z.unknown()).default({}),
});
export type ToolRequest = z.infer<typeof ToolRequestSchema>;

export const ToolErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().optional(),
});
export type ToolError = z.infer<typeof ToolErrorSchema>;

export const ToolResponseOkSchema = z.object({
  v: V,
  type: z.literal("tool_res"),
  id: z.string().min(1),
  ok: z.literal(true),
  result: z.unknown(),
});

export const ToolResponseErrSchema = z.object({
  v: V,
  type: z.literal("tool_res"),
  id: z.string().min(1),
  ok: z.literal(false),
  error: ToolErrorSchema,
});

export const ToolResponseSchema = z.union([ToolResponseOkSchema, ToolResponseErrSchema]);
export type ToolResponse =
  | { v: typeof PROTOCOL_VERSION; type: "tool_res"; id: string; ok: true; result?: unknown }
  | { v: typeof PROTOCOL_VERSION; type: "tool_res"; id: string; ok: false; error: ToolError };

// ---------------------------------------------------------------------------
// Composite message unions
// ---------------------------------------------------------------------------

/** Anything the extension may send after the handshake. */
export const ClientMessageSchema = z.union([PingSchema, PongSchema, ToolResponseSchema]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/** Anything the server may send after the handshake. */
export const ServerMessageSchema = z.union([PingSchema, PongSchema, ToolRequestSchema]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/** First frame(s) only. */
export const HandshakeClientSchema = HelloSchema;
export const HandshakeServerSchema = z.union([HelloOkSchema, HelloErrSchema]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function toolErrorResponse(id: string, error: ToolError): ToolResponse {
  return { v: PROTOCOL_VERSION, type: "tool_res", id, ok: false, error };
}

export function notImplemented(tool: ToolName): ToolError {
  return {
    code: "NOT_IMPLEMENTED",
    message: `${tool} is not wired yet.`,
    hint: "Lands with the chrome.debugger kernel milestone (memorial 004 D9/M1).",
  };
}

export function safeParse<S extends z.ZodTypeAny>(
  schema: S,
  raw: unknown,
): { ok: true; data: z.infer<S> } | { ok: false; error: string } {
  const parsed = schema.safeParse(raw);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, error: parsed.error.message };
}
