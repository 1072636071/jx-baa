import {
  PROTOCOL_VERSION,
  ScreenshotParamsSchema,
  NavigateParamsSchema,
  TabsParamsSchema,
  TOOL_CATALOG,
  notImplemented,
  toolErrorResponse,
  type ToolError,
  type ToolName,
  type ToolResponse,
} from "@jx-baa/protocol";

export interface NativeResult {
  result?: unknown;
  error?: ToolError;
}

export type AssetUploader = (name: string, dataUrl: string) => Promise<string>;

/**
 * Tools executable natively by the service worker today (no debugger API).
 * The chrome.debugger kernel takes over snapshot/click/type/console/network in M1.
 */
export async function executeNative(
  tool: ToolName,
  params: Record<string, unknown>,
  uploadAsset: AssetUploader,
): Promise<NativeResult> {
  const check = TOOL_CATALOG[tool].params.safeParse(params);
  if (!check.success) {
    return { error: { code: "BAD_PARAMS", message: check.error.message } };
  }

  switch (tool) {
    case "browser_navigate":
      return navigate(NavigateParamsSchema.parse(check.data).url);
    case "browser_tabs":
      return tabs(TabsParamsSchema.parse(check.data));
    case "browser_screenshot":
      return screenshot(uploadAsset, ScreenshotParamsSchema.parse(check.data).fullPage === true);
    default:
      return { error: notImplemented(tool) };
  }
}

export function wrapResponse(requestId: string, outcome: NativeResult): ToolResponse {
  return outcome.error !== undefined
    ? toolErrorResponse(requestId, outcome.error)
    : { v: PROTOCOL_VERSION, type: "tool_res", id: requestId, ok: true, result: outcome.result };
}

// --- native implementations -------------------------------------------------

async function navigate(url: string): Promise<NativeResult> {
  const tab = await activeTab();
  if (tab?.id !== undefined && tab.id !== null) {
    await chrome.tabs.update(tab.id, { url });
    return { result: { tabId: tab.id, url } };
  }
  const created = await chrome.tabs.create({ url });
  return { result: { tabId: created.id, url } };
}

async function tabs(params: { action: "list" | "select" | "new" | "close"; tabId?: number; url?: string }): Promise<NativeResult> {
  switch (params.action) {
    case "list": {
      const all = await chrome.tabs.query({});
      return {
        result: {
          tabs: all.map((t) => ({
            id: t.id ?? null,
            title: t.title ?? null,
            url: t.url ?? null,
            active: t.active,
          })),
        },
      };
    }
    case "select": {
      if (params.tabId === undefined) {
        return { error: { code: "BAD_PARAMS", message: "tabs.select requires tabId" } };
      }
      const updated = await chrome.tabs.update(params.tabId, { active: true });
      if (updated.windowId !== undefined) {
        await chrome.windows.update(updated.windowId, { focused: true }).catch(() => {});
      }
      return { result: { tabId: updated.id ?? params.tabId } };
    }
    case "new": {
      const created = await chrome.tabs.create({ url: params.url });
      return { result: { tabId: created.id, url: created.url ?? null } };
    }
    case "close": {
      if (params.tabId === undefined) {
        return { error: { code: "BAD_PARAMS", message: "tabs.close requires tabId" } };
      }
      await chrome.tabs.remove(params.tabId);
      return { result: { closed: params.tabId } };
    }
  }
}

async function screenshot(uploadAsset: AssetUploader, fullPageHint: boolean): Promise<NativeResult> {
  const tab = await activeTab();
  if (!tab || tab.windowId === undefined || tab.id === undefined || tab.id === null) {
    return { error: { code: "NO_ACTIVE_TAB", message: "No active tab to capture." } };
  }
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  const name = `shot-${Date.now()}.png`;
  const savedPath = await uploadAsset(name, dataUrl);
  return {
    result: {
      savedPath,
      fullPage: false,
      ...(fullPageHint
        ? { note: "fullPage=true requested; viewport captured for now — full-page lands with the kernel (M1)." }
        : {}),
      tabId: tab.id,
    },
  };
}

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}
