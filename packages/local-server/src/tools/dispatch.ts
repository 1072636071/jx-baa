import { randomUUID } from "node:crypto";
import {
  TOOL_CATALOG,
  type ToolError,
  type ToolName,
  type ToolResponse,
} from "@jx-baa/protocol";
import type { WsRelay } from "../relay/ws-relay";
import { maskSensitive } from "../store/masking";
import type { SessionLog } from "../store/session-log";

export interface DispatchResult {
  result?: unknown;
  error?: ToolError;
}

/**
 * Every tool is implemented by the bridge extension since the M1 kernel
 * milestone; the server validates, journals, and forwards. Each invocation
 * writes a typed begin/end pair to the session log — the parameter digest is
 * masked at the write boundary so no secret touches the JSONL (M3 01/02).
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

  const id = randomUUID();
  await session.write({
    kind: "tool.begin",
    ts: new Date().toISOString(),
    id,
    tool,
    params: maskSensitive(params),
  });

  const response: ToolResponse = await relay.callTool(tool, params);

  await session.write({
    kind: "tool.end",
    ts: new Date().toISOString(),
    id,
    ok: response.ok,
    outcome: maskSensitive(response.ok ? response.result : response.error),
  });

  return response.ok ? { result: response.result } : { error: response.error };
}
