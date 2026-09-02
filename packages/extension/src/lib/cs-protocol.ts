/**
 * Internal SW ⇄ content-script message contract (never crosses the relay).
 * The content script owns semantic knowledge: roles, accessible names,
 * geometry. The kernel turns that into trusted CDP input.
 */

export interface CsRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Interactive element as reported by the in-page indexer (bbox = document CSS px). */
export interface CsElement {
  id: string;
  role: string;
  name: string;
  tag: string;
  bbox: [number, number, number, number];
  editable: boolean;
  value?: string;
  disabled?: boolean;
}

export interface CsIndexResponse {
  ok: true;
  url: string;
  title: string | null;
  tree: string;
  elements: CsElement[];
}

export interface CsLocateResponse {
  ok: true;
  docRect: CsRect;
  /** Viewport CSS px center of the (scrolled-into-view) element. */
  center: [number, number];
  role: string;
  name: string;
  editable: boolean;
}

export interface CsFocusResponse {
  ok: true;
  tag: string;
  role: string;
  editable: boolean;
  cleared: boolean;
}

export interface CsErrorResponse {
  ok: false;
  error: string;
}

export type CsRequest =
  | { kind: "jx-baa-cs"; action: "ping" }
  | { kind: "jx-baa-cs"; action: "index"; maxElements?: number }
  | { kind: "jx-baa-cs"; action: "locate"; elementId: string }
  | { kind: "jx-baa-cs"; action: "focus"; elementId?: string; mode?: "clear" | "append" };

export type CsResponse =
  | { ok: true }
  | CsIndexResponse
  | CsLocateResponse
  | CsFocusResponse
  | CsErrorResponse;

export const DEFAULT_MAX_ELEMENTS = 300;

// ---------------------------------------------------------------------------
// Transparency banner contract (SW ⇄ content script, via chrome.runtime)
// ---------------------------------------------------------------------------

/** UI-relevant kernel state the SW pushes to / is asked for by the banner. */
export interface BannerState {
  attached: boolean;
  paused: boolean;
  optedOut: boolean;
}

/** Message kinds the transparency banner exchanges with the service worker. */
export const UI_MSG = {
  /** SW → CS: refresh the banner from the given BannerState. */
  pushState: "jx-baa-ui",
  /** CS → SW: request the current BannerState (reply: { ok, state }). */
  getState: "jx-baa-ui-get",
  /** CS → SW: user clicked「人工接管」. */
  takeover: "jx-baa-takeover",
  /** CS → SW: user clicked「恢复共驾」. */
  resume: "jx-baa-resume",
  /** CS → SW: user clicked ✕ (permanent opt-out). */
  optOut: "jx-baa-opt-out",
} as const;
