# PRD — M1 chrome.debugger kernel

Status: resolved（M1 内核实现已完成并交付，见 `issues/01-m1-kernel-implementation.md`）
Created: 2026-08-26
Source of truth: memorial 004 (`../annot-jx/docs/memorial/004-chrome-extension-mcp-browser-ops/context.md`, decisions D9/D10/D12/D16) + investigation ticket `001-extension-kernel-feasibility.md`. This PRD only pins the M1 slice.

## Goal

Replace the five structured `NOT_IMPLEMENTED` tool stubs with a working
chrome.debugger kernel inside the bridge extension, per ADR-0001:

- `browser_snapshot` — compressed text tree + interactive element index (elementId → role/name/bbox).
- `browser_click` / `browser_type` — content-script semantic locate → bbox center → trusted CDP input (`Input.dispatchMouseEvent` / `Input.insertText` + key events).
- `browser_screenshot` — full-page via `Page.captureScreenshot{captureBeyondViewport:true}`, fallback `Emulation.setDeviceMetricsOverride`; degraded mode falls back to `tabs.captureVisibleTab`.
- `browser_console_messages` / `browser_network_log` — Runtime/Log/Network domain subscriptions into per-tab ring buffers (cap 500, persisted in `chrome.storage.session`).

## Kernel rules (hard requirements)

- Long-lived debugger sessions: attach on demand, keep attached; never attach/detach cyclically.
- `onDetach` classification: `canceled_by_user` → mark tab opted-out, never auto re-attach; other reasons → one quick retry, then degraded mode (`devtools` when "Another debugger already attached").
- Degraded mode = content-script read-only: snapshot still works, click/type/console/network return structured errors, screenshot degrades to viewport capture.
- MV3 SW discipline: all state in `chrome.storage.session` / rebuilt lazily; event listeners registered top-level synchronously.
- No CDP remote debugging channel anywhere.

## Acceptance

1. Unit tests green (ring buffer, detach classification).
2. Full-stack e2e green: Playwright persistent context loads `dist/`, pairs with local-server, drives MCP stdio tools through navigate→snapshot→click→type→screenshot(fullPage) plus console/network/tabs assertions.
3. Findings for the three unverified items (chrome:// attachability, captureBeyondViewport range, DevTools-open attach error text) recorded and backfilled.
4. README milestone table + memorial 004 implementation record updated; self-review since `1f2aef7`.

## Comments

- 2026-08-26 implementation-time accepted additions (flagged as scope creep by the spec review, kept after review): (1) browser_snapshot may use the CDP DOMSnapshot read-only fallback when a kernel session already exists (serves chrome://-like pages without the content script; initiating NEW attaches stays http(s)-only); (2) browser_navigate polls for load completion before returning (≤12 s, best-effort) so navigate→snapshot is deterministic; (3) the e2e harness uses Chromium headless as a test vehicle only (CONTEXT.md notes the exception).
