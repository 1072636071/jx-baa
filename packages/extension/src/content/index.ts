import { computeAccessibleName } from "dom-accessibility-api";
import {
  type BannerState,
  type CsElement,
  type CsRequest,
  type CsResponse,
  DEFAULT_MAX_ELEMENTS,
  UI_MSG,
} from "../lib/cs-protocol";

/**
 * jx-baa content script — the kernel's eyes inside the page (isolated world).
 * Owns semantic indexing (role/name/bbox per memorial 004-D9), element
 * location for trusted-input handoff, and focus/clear preparation. Read-only
 * by design: it never synthesizes clicks; typing value changes are limited to
 * clearing fields before the kernel inserts text via Input.insertText.
 */

const INTERACTIVE_SELECTOR = [
  "a[href]",
  "button",
  "input:not([type='hidden'])",
  "textarea",
  "select",
  "summary",
  "[contenteditable='true']",
  "[contenteditable='']",
  "[onclick]",
  "[role='button']",
  "[role='link']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='menuitem']",
  "[role='tab']",
  "[role='switch']",
  "[role='option']",
  "[role='textbox']",
  "[role='searchbox']",
  "[role='combobox']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='treeitem']",
].join(",");

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "head", "meta", "link", "title"]);

const MAX_TREE_LINES = 220;
const MAX_TREE_CHARS = 12_000;
const MAX_NAME_CHARS = 120;
const MAX_VALUE_CHARS = 200;

// ---------------------------------------------------------------------------
// Message plumbing
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse): boolean => {
  const req = raw as CsRequest | null;
  if (!req || req.kind !== "jx-baa-cs") return false;
  void handle(req)
    .then(sendResponse)
    .catch((error: unknown) => {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies CsResponse);
    });
  return true; // async response
});

async function handle(req: CsRequest): Promise<CsResponse> {
  switch (req.action) {
    case "ping":
      return { ok: true };
    case "index":
      return indexPage(req.maxElements ?? DEFAULT_MAX_ELEMENTS);
    case "locate":
      return locate(req.elementId);
    case "focus":
      return prepareFocus(req.elementId, req.mode ?? "clear");
    default:
      return { ok: false, error: "unknown action" };
  }
}

// ---------------------------------------------------------------------------
// Transparency banner
// ---------------------------------------------------------------------------
//
// Rendered only while the kernel is attached (or paused): lets the human see
// the co-driving session and, per the manual-takeover milestone, temporarily
// take over (「人工接管」/「恢复共驾」) or permanently exit (✕). State is owned
// by the service worker (kernel-session) and pushed here via UI_MSG.

const BANNER_ROOT_ID = "jx-baa-banner-root";

// SW → CS state pushes. Kept separate from the jx-baa-cs request channel.
chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse): boolean => {
  const msg = raw as { kind?: string; state?: BannerState } | null;
  if (msg?.kind !== UI_MSG.pushState) return false;
  renderBanner(msg.state ?? { attached: false, paused: false, optedOut: false });
  sendResponse({ ok: true });
  return false;
});

// On (re)injection — including cross-navigation while attached — reconcile with
// the kernel's current state so the banner reappears with the right posture.
void chrome.runtime
  .sendMessage({ kind: UI_MSG.getState })
  .then((reply: unknown) => {
    const r = reply as { state?: BannerState } | null;
    if (r?.state) renderBanner(r.state);
  })
  .catch(() => {});

function sendUi(kind: string): void {
  void chrome.runtime.sendMessage({ kind }).catch(() => {});
}

function renderBanner(state: BannerState): void {
  let root = document.getElementById(BANNER_ROOT_ID);
  if (!state.attached && !state.paused) {
    root?.remove();
    return;
  }
  if (!root) {
    root = document.createElement("div");
    root.id = BANNER_ROOT_ID;
    root.setAttribute("data-jx-baa", "banner");
    root.setAttribute("role", "status");
    const style = root.style;
    style.position = "fixed";
    style.top = "12px";
    style.right = "12px";
    style.zIndex = "2147483647";
    style.display = "flex";
    style.alignItems = "center";
    style.gap = "8px";
    style.maxWidth = "min(90vw, 420px)";
    style.padding = "8px 12px";
    style.background = "rgba(10, 10, 10, 0.85)";
    style.color = "#fff";
    style.borderRadius = "8px";
    style.font = "13px/1.4 system-ui, -apple-system, sans-serif";
    style.boxShadow = "0 2px 12px rgba(0, 0, 0, 0.35)";
    (document.documentElement || document.body).appendChild(root);
  }

  root.replaceChildren();
  const label = document.createElement("span");
  label.textContent = state.paused ? "已接管 —" : "jx-baa 共驾中";
  root.appendChild(label);

  if (state.paused) {
    // Keep ✕ available during takeover so the user can still choose a
    // permanent opt-out (it outranks resume).
    root.appendChild(bannerButton("恢复共驾", "resume"));
    root.appendChild(bannerButton("✕", "opt-out", "secondary"));
  } else {
    root.appendChild(bannerButton("人工接管", "takeover"));
    root.appendChild(bannerButton("✕", "opt-out", "secondary"));
  }
}

function bannerButton(text: string, action: "takeover" | "resume" | "opt-out", tone: "primary" | "secondary" = "primary"): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = text;
  // Stable short value for tests/a11y, decoupled from the SW message kind.
  btn.dataset.jxBaa = action;
  btn.setAttribute("aria-label", text);
  const style = btn.style;
  style.border = "1px solid rgba(255,255,255,0.4)";
  style.background = tone === "secondary" ? "transparent" : "#ca8a04";
  style.color = "#fff";
  style.borderRadius = "6px";
  style.padding = "4px 10px";
  style.cursor = "pointer";
  style.font = "inherit";
  const kind = action === "takeover" ? UI_MSG.takeover : action === "resume" ? UI_MSG.resume : UI_MSG.optOut;
  btn.addEventListener("click", () => sendUi(kind));
  return btn;
}

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

function indexPage(maxElements: number): CsResponse & { ok: true } {
  const candidates = collectCandidates();
  const elements: CsElement[] = [];
  candidates.slice(0, maxElements).forEach((el, i) => {
    elements.push(toCsElement(`e${i}`, el));
  });
  return {
    ok: true,
    url: location.href,
    title: document.title || null,
    tree: buildTree(elements),
    elements,
  };
}

function collectCandidates(): HTMLElement[] {
  const all = Array.from(document.body?.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR) ?? []);
  if (all.length === 0) return [];

  // Deduplicate: keep only the outermost interactive element when one is
  // nested inside another (e.g. a[role=button] inside a real <button>).
  // Sort shallow-first so a parent is always seen before its descendants.
  const byDepth = all.map((el) => ({ el, depth: domDepth(el) }));
  byDepth.sort((a, b) => a.depth - b.depth);

  const kept: HTMLElement[] = [];
  for (const { el } of byDepth) {
    let contained = false;
    for (const k of kept) {
      if (k.contains(el)) {
        contained = true;
        break;
      }
    }
    if (!contained) kept.push(el);
  }

  // Visibility check is expensive (forces layout); do it last on the
  // deduplicated set.
  const visible = kept.filter(isVisible);

  // Hard cap: pathological pages should not hang the agent.
  const CAP = 800;
  if (visible.length > CAP) {
    console.warn(`[jx-baa-cs] truncated interactive list from ${visible.length} to ${CAP}`);
    return visible.slice(0, CAP);
  }
  return visible;
}

function domDepth(el: Element): number {
  let d = 0;
  let cur: Element | null = el;
  while (cur) {
    d++;
    cur = cur.parentElement;
  }
  return d;
}

function isVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return false;
  const style = getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

function toCsElement(id: string, el: HTMLElement): CsElement {
  const rect = el.getBoundingClientRect();
  const docX = rect.x + window.scrollX;
  const docY = rect.y + window.scrollY;
  const editable =
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.getAttribute("contenteditable") === "true" ||
    el.getAttribute("contenteditable") === "";
  const base: CsElement = {
    id,
    role: roleOf(el),
    name: truncate(accessibleNameOf(el), MAX_NAME_CHARS),
    tag: el.tagName.toLowerCase(),
    bbox: [Math.round(docX), Math.round(docY), Math.round(rect.width), Math.round(rect.height)],
    editable,
  };
  const value = elementValue(el);
  if (value !== null) base.value = value;
  const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";
  if (disabled) base.disabled = true;
  return base;
}

function accessibleNameOf(el: HTMLElement): string {
  try {
    const computed = computeAccessibleName(el);
    if (computed && computed.trim().length > 0) return computed.trim();
  } catch {
    // dom-accessibility-api throws on exotic nodes; fall through.
  }
  const explicit =
    el.getAttribute("aria-label") ??
    el.getAttribute("alt") ??
    el.getAttribute("placeholder") ??
    el.getAttribute("title");
  if (explicit && explicit.trim().length > 0) return explicit.trim();
  const own = ownText(el);
  return own;
}

function ownText(el: HTMLElement): string {
  let text = "";
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
  }
  return collapse(text);
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function elementValue(el: HTMLElement): string | null {
  if (el instanceof HTMLInputElement) {
    if (el.type === "checkbox" || el.type === "radio") return el.checked ? "checked" : "unchecked";
    return el.value.length > 0 ? truncate(collapse(el.value), MAX_VALUE_CHARS) : null;
  }
  if (el instanceof HTMLTextAreaElement) {
    return el.value.length > 0 ? truncate(collapse(el.value), MAX_VALUE_CHARS) : null;
  }
  if (el.isContentEditable) {
    return collapse(el.textContent ?? "").length > 0 ? truncate(collapse(el.textContent ?? ""), MAX_VALUE_CHARS) : null;
  }
  return null;
}

function roleOf(el: HTMLElement): string {
  const explicit = el.getAttribute("role");
  if (explicit) return explicit.split(/\s+/)[0];
  const tag = el.tagName.toLowerCase();
  switch (tag) {
    case "a":
      return el.hasAttribute("href") ? "link" : "generic";
    case "button":
    case "summary":
      return "button";
    case "input": {
      const type = (el as HTMLInputElement).type;
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (type === "submit" || type === "reset" || type === "button" || type === "image") return "button";
      return "textbox";
    }
    case "textarea":
      return "textbox";
    case "select":
      return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? "listbox" : "combobox";
    default:
      if (el.isContentEditable) return "textbox";
      return tag;
  }
}

// ---------------------------------------------------------------------------
// Compressed text tree
// ---------------------------------------------------------------------------

function buildTree(elements: CsElement[]): string {
  const byNode = new Map<Node, CsElement>();
  // Re-derive the candidate order used in indexPage() so tree lines can carry `#id`.
  const candidates = collectCandidates();
  candidates.forEach((el, i) => {
    if (i < elements.length) byNode.set(el, elements[i]);
  });

  const lines: string[] = [];
  let chars = 0;

  const push = (depth: number, text: string): boolean => {
    if (lines.length >= MAX_TREE_LINES || chars >= MAX_TREE_CHARS) return false;
    const line = `${"  ".repeat(depth)}${text}`;
    lines.push(line);
    chars += line.length;
    return true;
  };

  const walk = (node: Node, depth: number): void => {
    if (depth > 14 || lines.length >= MAX_TREE_LINES || chars >= MAX_TREE_CHARS) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = collapse(node.textContent ?? "");
      // Keep anything readable plus short numerics ("1") that carry state.
      if (text.length > 1 || /\d/.test(text)) push(depth, text.slice(0, 160));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;

    const marker = byNode.has(el) ? ` #${byNode.get(el)?.id}` : "";

    // Landmarks and headings first.
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      push(depth, `[h${heading[1]}] ${collapse(el.textContent ?? "").slice(0, 160)}${marker}`);
      return;
    }
    const landmark = landmarkLabel(el);
    let bodyDepth = depth;
    if (landmark) {
      push(depth, `[${landmark}]`);
      bodyDepth = depth + 1;
    }
    if (tag === "svg") {
      push(bodyDepth, `[svg]${marker}`);
      return;
    }

    const role = byNode.get(el)?.role;
    if (byNode.has(el)) {
      const csEl = byNode.get(el) as CsElement;
      const bits = [`[${csEl.role}]`, csEl.name];
      if (csEl.value) bits.push(`= ${csEl.value}`);
      if (csEl.disabled) bits.push("(disabled)");
      push(depth, `${bits.filter((b) => b.length > 0).join(" ")}${marker}`);
      // Don't descend into leaf controls except selects/options.
      if (["textbox", "button", "link", "checkbox", "radio", "slider", "combobox"].includes(role ?? "")) {
        if (role !== "combobox") return;
      }
    }

    if (tag === "p" || tag === "blockquote" || tag === "li" || tag === "figcaption" || tag === "label" || tag === "dt" || tag === "dd") {
      const text = collapse(el.textContent ?? "");
      if (text.length > 1) push(depth, text.slice(0, 160));
      return;
    }

    for (const child of el.childNodes) walk(child, bodyDepth);
  };

  if (document.body) {
    const startDepth = landmarkLabel(document.body) ? 1 : 0;
    for (const child of document.body.childNodes) walk(child, startDepth);
  }
  return lines.join("\n");
}

function landmarkLabel(el: HTMLElement): string | null {
  const explicit = el.getAttribute("role");
  if (explicit && ["main", "navigation", "banner", "contentinfo", "complementary", "region", "form", "search", "alert", "dialog"].includes(explicit)) {
    return explicit;
  }
  switch (el.tagName.toLowerCase()) {
    case "main":
      return "main";
    case "nav":
      return "navigation";
    case "header":
      return closestLandmarkFree(el) ? null : "banner";
    case "footer":
      return closestLandmarkFree(el) ? null : "contentinfo";
    case "aside":
      return "complementary";
    case "dialog":
      return "dialog";
    default:
      return null;
  }
}

/** header/footer only count as landmarks outside sectioning ancestors. */
function closestLandmarkFree(el: HTMLElement): boolean {
  let cur: HTMLElement | null = el.parentElement;
  while (cur) {
    const tag = cur.tagName.toLowerCase();
    if (tag === "main" || tag === "article" || tag === "section" || tag === "aside" || tag === "nav") return true;
    cur = cur.parentElement;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Locate / focus
// ---------------------------------------------------------------------------

async function locate(elementId: string): Promise<CsResponse> {
  const el = resolveById(elementId);
  if (!el) return { ok: false, error: `element ${elementId} not found on the current page` };
  safeScrollIntoView(el);
  const rect = el.getBoundingClientRect();
  const docRect = {
    x: Math.round(rect.x + window.scrollX),
    y: Math.round(rect.y + window.scrollY),
    w: Math.round(rect.width),
    h: Math.round(rect.height),
  };
  const center = viewportCenter(el);
  return {
    ok: true,
    docRect,
    center,
    role: roleOf(el),
    name: truncate(accessibleNameOf(el), MAX_NAME_CHARS),
    editable:
      el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable,
  };
}

/** Scroll only the main document to bring the element into the viewport centre.
 *  Avoids scrollIntoView which can thrash on pages with sticky/fixed headers
 *  or nested scroll containers (e.g. Baidu homepage). */
function safeScrollIntoView(el: HTMLElement): void {
  const rect = el.getBoundingClientRect();
  const targetY = window.scrollY + rect.y - window.innerHeight / 2 + rect.height / 2;
  window.scrollTo({ top: Math.max(0, targetY), behavior: "instant" });
}

function viewportCenter(el: HTMLElement): [number, number] {
  const rect = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return [
    Math.round(Math.min(Math.max(rect.x + rect.width / 2, 1), vw - 1)),
    Math.round(Math.min(Math.max(rect.y + rect.height / 2, 1), vh - 1)),
  ];
}

function resolveById(elementId: string): HTMLElement | null {
  const index = Number.parseInt(/^e(\d+)$/.exec(elementId)?.[1] ?? "", 10);
  if (!Number.isInteger(index) || index < 0) return null;
  const candidates = collectCandidates();
  return candidates[index] ?? null;
}

async function prepareFocus(elementId: string | undefined, mode: "clear" | "append"): Promise<CsResponse> {
  const el = (elementId ? resolveById(elementId) : (document.activeElement as HTMLElement | null)) ?? null;
  if (!el) return { ok: false, error: elementId ? `element ${elementId} not found` : "no focused element" };
  safeScrollIntoView(el);
  el.focus();

  let cleared = false;
  if (mode === "clear") cleared = clearValue(el);
  else moveCaretToEnd(el);

  return {
    ok: true,
    tag: el.tagName.toLowerCase(),
    role: roleOf(el),
    editable: el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable,
    cleared,
  };
}

/**
 * Empty a field and notify frameworks. Uses the native value setter so
 * React/Vue controlled inputs observe the change, then dispatches a bubbling
 * InputEvent. The subsequent text arrives via CDP Input.insertText (trusted).
 */
function clearValue(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(el, "");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return el.value.length === 0;
  }
  if (el.isContentEditable) {
    const sel = window.getSelection();
    if (!sel) return false;
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("delete");
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    return collapse(el.textContent ?? "").length === 0;
  }
  return false;
}

function moveCaretToEnd(el: HTMLElement): void {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const end = el.value.length;
    el.setSelectionRange(end, end);
    return;
  }
  if (el.isContentEditable) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
