import { TOOL_CATALOG, TOOL_NAMES } from "@jx-baa/protocol";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { z } from "zod";
import type { WsRelay } from "../relay/ws-relay";
import type { SessionLog } from "../store/session-log";
import { dispatchTool } from "../tools/dispatch";

export function buildMcpServer(deps: { relay: WsRelay; session: SessionLog }): McpServer {
  const server = new McpServer({ name: "jx-baa", version: "0.0.1" });

  for (const name of TOOL_NAMES) {
    const entry = TOOL_CATALOG[name];
    server.tool(name, entry.description, rawShapeOf(entry.params), async (params) => {
      const out = await dispatchTool(deps.relay, deps.session, name, params as Record<string, unknown>);
      const payload = out.error
        ? { ok: false, error: out.error }
        : { ok: true, result: out.result };
      return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
    });
  }

  return server;
}

export async function connectStdio(server: McpServer): Promise<void> {
  await server.connect(new StdioServerTransport());
}

/** SDK expects a ZodRawShape; every catalog entry is a z.object so `.shape` is available. */
function rawShapeOf(schema: z.ZodTypeAny): z.ZodRawShape {
  const shape = (schema as { shape?: unknown }).shape;
  return typeof shape === "object" && shape !== null ? (shape as z.ZodRawShape) : {};
}
