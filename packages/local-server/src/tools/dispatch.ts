import {
  TOOL_CATALOG,
  type ToolError,
  type ToolName,
  type ToolResponse,
} from "@jx-baa/protocol";
import type { WsRelay } from "../relay/ws-relay";
import type { SessionLog } from "../store/session-log";

export interface DispatchResult {
  result?: unknown;
  error?: ToolError;
}

/**
 * Every tool is implemented by the bridge extension since the M1 kernel
 * milestone; the server validates, journals, and forwards.
 */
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

  const response: ToolResponse = await relay.callTool(tool, params);

  await session.event("tool_result", {
    tool,
    ok: response.ok,
    ...(response.ok ? { result: response.result } : { error: response.error }),
  });

  return response.ok ? { result: response.result } : { error: response.error };
}
