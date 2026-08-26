import {
  PROTOCOL_VERSION,
  TOOL_CATALOG,
  notImplemented,
  type ToolError,
  type ToolName,
  type ToolResponse,
} from "@jx-baa/protocol";
import type { WsRelay } from "../relay/ws-relay";
import type { SessionLog } from "../store/session-log";

/** Tools executable natively by the extension SW today; the rest wait for the kernel (M1). */
const LIVE_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  "browser_navigate",
  "browser_screenshot",
  "browser_tabs",
]);

export interface DispatchResult {
  result?: unknown;
  error?: ToolError;
}

export async function dispatchTool(
  relay: WsRelay,
  session: SessionLog,
  tool: ToolName,
  params: Record<string, unknown>,
): Promise<DispatchResult> {
  // Validate against the shared catalog before anything crosses the wire.
  const check = TOOL_CATALOG[tool].params.safeParse(params);
  if (!check.success) {
    return { error: { code: "BAD_PARAMS", message: check.error.message } };
  }

  await session.event("tool_call", { tool, params });

  let response: ToolResponse;
  if (!LIVE_TOOLS.has(tool)) {
    response = { v: PROTOCOL_VERSION, type: "tool_res", id: "local", ok: false, error: notImplemented(tool) };
  } else {
    response = await relay.callTool(tool, params);
  }

  await session.event("tool_result", {
    tool,
    ok: response.ok,
    ...(response.ok ? { result: response.result } : { error: response.error }),
  });

  return response.ok ? { result: response.result } : { error: response.error };
}
