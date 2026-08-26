import {
  ClickParamsSchema,
  ConsoleMessagesParamsSchema,
  type ConsoleMessagesResult,
  type NavigateParams,
  NavigateParamsSchema,
  NetworkLogParamsSchema,
  type NetworkLogResult,
  PROTOCOL_VERSION,
  type ScreenshotParams,
  ScreenshotParamsSchema,
  type SnapshotElement,
  type SnapshotResult,
  SnapshotResultSchema,
  TOOL_CATALOG,
  type TabsParams,
  TabsParamsSchema,
  type ToolError,
  type ToolName,
  type ToolResponse,
  type TypeParams,
  TypeParamsSchema,
  notImplemented,
  toolErrorResponse,
} from "@jx-baa/protocol";
import { csRequest } from "../kernel/cs-client";
import { KernelError, type KernelSession } from "../kernel/kernel-session";
import type { CsErrorResponse, CsIndexResponse, CsLocateResponse } from "../lib/cs-protocol";
import type { AssetUploader } from "./assets";

export interface NativeResult {
  result?: unknown;
  error?: ToolError;
}

export interface ToolContext {
  kernel: KernelSession;
  uploadAsset: AssetUploader;
}

/**
 * Unified executor for all eight browser_* tools. Native (tabs/navigate) ops
 * run without the debugger; kernel ops attach on demand and degrade with
 * structured errors per ADR-0001.
 */
export async function executeTool(
  tool: ToolName,
  params: Record<string, unknown>,
  ctx: ToolContext,
): Promise<NativeResult> {
  const check = TOOL_CATALOG[tool].params.safeParse(params);
  if (!check.success) {
    return { error: { code: "BAD_PARAMS", message: check.error.message } };
  }

  try {
    switch (tool) {
      case "browser_navigate":
        return await navigate(NavigateParamsSchema.parse(check.data).url);
      case "browser_tabs":
        return await tabs(TabsParamsSchema.parse(check.data));
      case "browser_snapshot":
        return await snapshot(ctx);
      case "browser_click":
        return await click(ctx, ClickParamsSchema.parse(check.data));
      case "browser_type":
        return await type(ctx, TypeParamsSchema.parse(check.data));
      case "browser_screenshot":
        return await screenshot(ctx, ScreenshotParamsSchema.parse(check.data));
      case "browser_console_messages":
        return await consoleMessages(ctx, ConsoleMessagesParamsSchema.parse(check.data));
      case "browser_network_log":
        return await networkLog(ctx, NetworkLogParamsSchema.parse(check.data));
      default:
        return { error: notImplemented(tool) };
    }
  } catch (error) {
    if (error instanceof KernelError) return { error: error.toolError };
    return { error: { code: "TOOL_FAILED", message: error instanceof Error ? error.message : String(error) } };
  }
}

export function wrapResponse(requestId: string, outcome: NativeResult): ToolResponse {
  return outcome.error !== undefined
    ? toolErrorResponse(requestId, outcome.error)
    : { v: PROTOCOL_VERSION, type: "tool_res", id: requestId, ok: true, result: outcome.result };
}

// --- shared helpers -----------------------------------------------------------

interface ActiveTarget {
  tabId: number;
  windowId?: number;
}

async function activeTab(): Promise<ActiveTarget> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id === undefined) {
    throw new KernelError({ code: "NO_ACTIVE_TAB", message: "No active tab." });
  }
  return { tabId: tab.id, windowId: tab.windowId };
}

// --- native tools (no debugger needed) ----------------------------------------

async function navigate(url: string): Promise<NativeResult> {
  const { tabId } = await activeTab();
  await chrome.tabs.update(tabId, { url });
  // Best-effort wait for the document to settle so an immediate follow-up
  // snapshot/click operates on the new page, not the navigation gap.
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === "complete") break;
    } catch {
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { result: { tabId, url } };
}

async function tabs(params: TabsParams): Promise<NativeResult> {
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

// --- kernel tools ----------------------------------------------------------------

/** browser_snapshot never attaches by itself — reading stays banner-free. */
async function snapshot(ctx: ToolContext): Promise<NativeResult> {
  const { tabId } = await activeTab();
  const mode = await ctx.kernel.modeLabel(tabId);

  try {
    const index = await csRequest<CsIndexResponse | CsErrorResponse>(tabId, { kind: "jx-baa-cs", action: "index" });
    if (!index.ok) throw new Error(index.error);
    const result: SnapshotResult = SnapshotResultSchema.parse({
      tabId,
      url: index.url,
      title: index.title,
      mode,
      tree: index.tree,
      elements: index.elements,
    });
    return { result };
  } catch {
    // No content script (restricted page / mid-navigation). Initiating a NEW
    // attach is limited to web pages — never spawn a banner on about:blank or
    // chrome:// just to read them — but an ALREADY-attached session survives
    // cross-navigation, so the CDP read path stays available there.
    let pageUrl = "";
    try {
      pageUrl = (await chrome.tabs.get(tabId)).url ?? "";
    } catch {
      // Tab vanished — fall through to the structured error.
    }
    const webPage = /^https?:/i.test(pageUrl);
    const fallback = webPage || mode === "kernel" ? await domSnapshotFallback(ctx, tabId, mode) : null;
    if (fallback) return { result: fallback };
    throw new KernelError({
      code: "SNAPSHOT_UNAVAILABLE",
      message: `No content script in this page and no debugger session (mode: ${mode}).`,
      hint: "Operate on a regular http(s) page.",
    });
  }
}

interface DomSnapshotPayload {
  documents: {
    url?: string;
    title?: string;
    nodes?: {
      nodeName?: string[];
      nodeValue?: string[];
      attributes?: string[][];
      childIds?: number[][];
      backendNodeId?: number[];
    };
    layout?: { nodeIndex?: number[]; boundingBox?: number[][] };
  }[];
}

/** Read-only DOM outline for pages without our content script. */
async function domSnapshotFallback(
  ctx: ToolContext,
  tabId: number,
  mode: string,
): Promise<SnapshotResult | null> {
  try {
    await ctx.kernel.ensureAttached(tabId);
    const snap = await ctx.kernel.send<DomSnapshotPayload>(tabId, "DOMSnapshot.captureSnapshot");
    const doc = snap.documents[0];
    if (!doc?.nodes) {
      ctx.kernel.log(`dom-snapshot fallback: no documents/nodes for ${pageUrlLabel(snap)}`);
      return null;
    }

    const nodes = doc.nodes;
    const tagOf = (i: number): string => (nodes.nodeName?.[i] ?? "").toLowerCase();
    const attrOf = (i: number): Record<string, string> => {
      const flat = nodes.attributes?.[i] ?? [];
      const map: Record<string, string> = {};
      for (let k = 0; k + 1 < flat.length; k += 2) map[flat[k]] = flat[k + 1];
      return map;
    };

    // boundingBox per nodeIndex (layout entries reference node indexes).
    const bboxByNode = new Map<number, number[]>();
    const layoutIdx = doc.layout?.nodeIndex ?? [];
    const boxes = doc.layout?.boundingBox ?? [];
    layoutIdx.forEach((nodeIndex, k) => bboxByNode.set(nodeIndex, boxes[k]));

    const elements: SnapshotElement[] = [];
    const lines: string[] = [];
    const walk = (i: number, depth: number): void => {
      if (depth > 14 || lines.length >= 220) return;
      const tag = tagOf(i);
      if (tag === "#text") {
        const text = (nodes.nodeValue?.[i] ?? "").replace(/\s+/g, " ").trim();
        if (text.length > 1 && depth > 0) lines.push(`${"  ".repeat(depth)}${text.slice(0, 160)}`);
        return;
      }
      if (["script", "style", "head", "meta", "link", "noscript"].includes(tag)) return;

      const attrs = attrOf(i);
      const box = bboxByNode.get(i);
      const name =
        attrs["aria-label"] ?? attrs.alt ?? attrs.placeholder ?? attrs.title ?? attrs.name ?? attrs.id ?? "";
      let marker = "";
      if (box && isInteractiveTag(tag)) {
        const id = `e${elements.length}`;
        elements.push({
          id,
          role: implicitRole(tag),
          name: name.slice(0, 120),
          tag,
          bbox: [Math.round(box[0]), Math.round(box[1]), Math.round(box[2]), Math.round(box[3])],
        });
        marker = ` #${id}`;
      }
      const label = name.length > 0 ? ` ${name.slice(0, 120)}` : "";
      lines.push(`${"  ".repeat(depth)}[${tag}]${label}${marker}`);

      for (const child of nodes.childIds?.[i] ?? []) walk(child, depth + 1);
    };

    // Root document node: find the node no one lists as a child.
    const hasParent = new Set<number>();
    for (const children of nodes.childIds ?? []) for (const c of children) hasParent.add(c);
    for (let i = 0; i < (nodes.nodeName?.length ?? 0); i++) {
      if (!hasParent.has(i)) walk(i, 0);
    }

    return SnapshotResultSchema.parse({
      tabId,
      url: doc.url ?? "",
      title: doc.title ?? null,
      mode: `${mode}+dom-snapshot`,
      tree: lines.join("\n"),
      elements,
    });
  } catch (error) {
    if (error instanceof KernelError) throw error;
    // Surface the real cause instead of silently degrading to
    // SNAPSHOT_UNAVAILABLE — restricted targets may fail here legitimately.
    throw new KernelError({
      code: "DOM_SNAPSHOT_FAILED",
      message: `CDP DOM snapshot fallback failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}

function pageUrlLabel(snap: DomSnapshotPayload): string {
  return snap.documents[0]?.url ?? "(no document)";
}

function isInteractiveTag(tag: string): boolean {
  return ["a", "button", "input", "textarea", "select", "summary"].includes(tag);
}

function implicitRole(tag: string): string {
  switch (tag) {
    case "a":
      return "link";
    case "button":
    case "summary":
      return "button";
    case "input":
    case "textarea":
      return "textbox";
    case "select":
      return "combobox";
    default:
      return tag;
  }
}

async function resolveClickCenter(
  ctx: ToolContext,
  tabId: number,
  elementId: string | undefined,
  x: number | undefined,
  y: number | undefined,
): Promise<[number, number]> {
  if (x !== undefined || y !== undefined) {
    if (x === undefined || y === undefined) {
      throw new KernelError({ code: "BAD_PARAMS", message: "click requires both x and y when coordinates are used" });
    }
    return [x, y];
  }
  if (elementId === undefined) {
    throw new KernelError({
      code: "BAD_PARAMS",
      message: "click requires elementId or x/y coordinates",
      hint: "Run browser_snapshot first; ids look like #e12.",
    });
  }
  const located = await csRequest<CsLocateResponse | CsErrorResponse>(tabId, {
    kind: "jx-baa-cs",
    action: "locate",
    elementId,
  });
  if (!located.ok) {
    throw new KernelError({
      code: "ELEMENT_NOT_FOUND",
      message: located.error,
      hint: "The page changed since the last snapshot — re-run browser_snapshot.",
    });
  }
  return located.center;
}

async function dispatchMouseClick(kernel: KernelSession, tabId: number, x: number, y: number): Promise<void> {
  const base = { x, y, button: "left" as const };
  await kernel.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mouseMoved", buttons: 0, clickCount: 0 });
  await kernel.send(tabId, "Input.dispatchMouseEvent", {
    ...base,
    type: "mousePressed",
    buttons: 1,
    clickCount: 1,
  });
  await kernel.send(tabId, "Input.dispatchMouseEvent", {
    ...base,
    type: "mouseReleased",
    buttons: 0,
    clickCount: 1,
  });
}

async function click(
  ctx: ToolContext,
  params: { elementId?: string; x?: number; y?: number },
): Promise<NativeResult> {
  const { tabId } = await activeTab();
  await ctx.kernel.ensureAttached(tabId);
  const center = await resolveClickCenter(ctx, tabId, params.elementId, params.x, params.y);
  await dispatchMouseClick(ctx.kernel, tabId, center[0], center[1]);
  return {
    result: {
      clicked: params.elementId ? { elementId: params.elementId } : { x: center[0], y: center[1] },
      center,
      tabId,
    },
  };
}

async function type(ctx: ToolContext, params: TypeParams): Promise<NativeResult> {
  const { tabId } = await activeTab();
  await ctx.kernel.ensureAttached(tabId);

  const prepared = await csRequest<
    | { ok: true; tag: string; role: string; editable: boolean; cleared: boolean }
    | CsErrorResponse
  >(tabId, {
    kind: "jx-baa-cs",
    action: "focus",
    ...(params.elementId ? { elementId: params.elementId } : {}),
    mode: params.append ? "append" : "clear",
  });
  if (!prepared.ok) {
    throw new KernelError({
      code: "ELEMENT_NOT_FOUND",
      message: prepared.error ?? "could not focus target",
      hint: "Re-run browser_snapshot and use a fresh #id.",
    });
  }

  if (params.text.length > 0) {
    await ctx.kernel.send(tabId, "Input.insertText", { text: params.text });
  }

  if (params.submit) {
    // text:"\r" matters: without it Chrome treats the key as producing no
    // input and skips the default action (form submission).
    const enterBase = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      text: "\r",
      unmodifiedText: "\r",
    };
    await ctx.kernel.send(tabId, "Input.dispatchKeyEvent", { type: "keyDown", ...enterBase });
    await ctx.kernel.send(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...enterBase });
  }

  return {
    result: {
      typed: params.text.length,
      submitted: params.submit === true,
      target: { tag: prepared.tag, editable: prepared.editable, cleared: prepared.cleared },
      appendMode: params.append === true,
      tabId,
    },
  };
}

interface LayoutMetrics {
  cssContentSize?: { width: number; height: number };
  contentSize?: { width: number; height: number };
}

async function captureFullPagePng(
  ctx: ToolContext,
  tabId: number,
  clip?: { x: number; y: number; width: number; height: number },
): Promise<{ dataUrl: string; width: number; height: number; method: string }> {
  let region = clip;
  if (!region) {
    const metrics = await ctx.kernel.send<LayoutMetrics>(tabId, "Page.getLayoutMetrics");
    const size = metrics.cssContentSize ?? metrics.contentSize;
    if (!size || size.width <= 0 || size.height <= 0) {
      throw new KernelError({ code: "SCREENSHOT_FAILED", message: "Page reported an empty content size." });
    }
    region = { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height) };
  }

  // Primary path: captureBeyondViewport (work ticket 001 §1d).
  try {
    const shot = await ctx.kernel.send<{ data: string }>(tabId, "Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { ...region, scale: 1 },
    });
    return { dataUrl: toDataUrl(shot.data), width: region.width, height: region.height, method: "captureBeyondViewport" };
  } catch (error) {
    ctx.kernel.log(`captureBeyondViewport failed (${error instanceof Error ? error.message : String(error)}) — falling back to device-metrics override`);
  }

  // Fallback: enlarge the viewport, capture, restore.
  const cappedWidth = Math.min(region.width, 16_384);
  const cappedHeight = Math.min(region.height, 16_384);
  await ctx.kernel.send(tabId, "Emulation.setDeviceMetricsOverride", {
    width: cappedWidth,
    height: Math.min(cappedHeight - region.y, 16_384),
    deviceScaleFactor: 1,
    mobile: false,
  });
  try {
    const shot = await ctx.kernel.send<{ data: string }>(tabId, "Page.captureScreenshot", { format: "png" });
    return { dataUrl: toDataUrl(shot.data), width: cappedWidth, height: cappedHeight, method: "metrics-override" };
  } finally {
    await ctx.kernel.send(tabId, "Emulation.clearDeviceMetricsOverride").catch(() => {});
  }
}

function toDataUrl(base64: string): string {
  return base64.startsWith("data:") ? base64 : `data:image/png;base64,${base64}`;
}

async function screenshot(ctx: ToolContext, params: ScreenshotParams): Promise<NativeResult> {
  const { tabId, windowId } = await activeTab();
  const wantsBeyondViewport = params.fullPage === true || params.elementId !== undefined;

  // PRD: when the kernel is unavailable (degraded / user-detached), a
  // full-page request degrades to a viewport capture instead of failing —
  // unless an element clip was requested (needs the content script anyway).
  let degradeNote: string | undefined;
  if (wantsBeyondViewport) {
    try {
      await ctx.kernel.ensureAttached(tabId);
    } catch (error) {
      const code = error instanceof KernelError ? error.toolError.code : undefined;
      const degradable =
        code === "USER_DETACHED" || code === "DEGRADED_DEVTOOLS" || code === "DEGRADED_UNATTACHABLE";
      if (!degradable || params.elementId !== undefined) throw error;
      degradeNote = `${code}: captured the visible viewport instead of the full page.`;
    }
  }

  if (wantsBeyondViewport && degradeNote === undefined) {
    let clip: { x: number; y: number; width: number; height: number } | undefined;
    if (params.elementId) {
      const located = await csRequest<CsLocateResponse | CsErrorResponse>(tabId, {
        kind: "jx-baa-cs",
        action: "locate",
        elementId: params.elementId,
      });
      if (!located.ok) {
        throw new KernelError({ code: "ELEMENT_NOT_FOUND", message: located.error });
      }
      clip = {
        x: located.docRect.x,
        y: located.docRect.y,
        width: Math.max(located.docRect.w, 1),
        height: Math.max(located.docRect.h, 1),
      };
    }
    const captured = await captureFullPagePng(ctx, tabId, clip);
    const savedPath = await ctx.uploadAsset(`shot-${Date.now()}.png`, captured.dataUrl);
    return {
      result: {
        savedPath,
        fullPage: clip === undefined,
        width: captured.width,
        height: captured.height,
        method: captured.method,
        tabId,
      },
    };
  }

  // Viewport capture without the debugger (native path) — also the degraded
  // fallback for full-page requests when the kernel is unavailable.
  if (windowId === undefined) {
    return { error: { code: "NO_ACTIVE_TAB", message: "No window to capture." } };
  }
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  const savedPath = await ctx.uploadAsset(`shot-${Date.now()}.png`, dataUrl);
  return {
    result: {
      savedPath,
      fullPage: false,
      method: "captureVisibleTab",
      ...(degradeNote ? { degraded: degradeNote } : {}),
      tabId,
    },
  };
}

async function consoleMessages(
  ctx: ToolContext,
  params: { limit?: number },
): Promise<NativeResult> {
  const { tabId } = await activeTab();
  await ctx.kernel.ensureAttached(tabId); // subscriptions ride the live session
  const log = await ctx.kernel.consoleFor(tabId);
  const result: ConsoleMessagesResult = {
    tabId,
    messages: log.list(params.limit),
  };
  return { result };
}

async function networkLog(ctx: ToolContext, params: { limit?: number }): Promise<NativeResult> {
  const { tabId } = await activeTab();
  await ctx.kernel.ensureAttached(tabId);
  const log = await ctx.kernel.networkFor(tabId);
  const result: NetworkLogResult = {
    tabId,
    requests: log.list(params.limit),
  };
  return { result };
}
