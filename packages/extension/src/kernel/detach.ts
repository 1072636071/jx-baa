/**
 * Classification of chrome.debugger detach reasons and attach failures.
 * Policy source: ADR-0001 / memorial 004-D9 — long-lived sessions, never fight
 * the user, degrade to content-script read-only while DevTools holds the tab.
 *
 * Kept pure (string in / enum out) so the policy is unit-testable without a
 * running browser.
 */

/** Why did an attached target go away? */
export type DetachKind =
  /** Tab navigated away/closed — drop all state silently. */
  | "tab-closed"
  /**
   * Anything else (DevTools taking the slot, a `canceled_by_user` from the
   * runtime/browser policy, a competing tool). Treated as a TRANSIENT detach:
   * auto-reattach, settle to read-only if it persists. Permanent opt-out is
   * exclusively the banner's ✕ (kernel.optOut) — external detaches never set
   * optedOut, otherwise enterprise/DevTools environments lock every tab out.
   */
  | "devtools";

export function classifyDetach(reason: string | undefined): DetachKind {
  switch (reason) {
    case "target_closed":
      return "tab-closed";
    default:
      // `canceled_by_user` (inspector closed, managed-browser policy killing
      // chrome.debugger) is reported on normal detach; it must NOT be treated
      // as a permanent user opt-out. Falling through keeps it reattachable.
      return "devtools";
  }
}

/** Why did chrome.debugger.attach fail? */
export type AttachFailure =
  /** Another client (DevTools, or a stale session of ours) holds the tab. */
  | "already-attached"
  /** Target cannot be debugged (restricted page, crashed renderer, …). */
  | "unattachable"
  /** The tabId no longer exists. */
  | "tab-gone"
  | "unknown";

export function classifyAttachError(message: string): AttachFailure {
  const m = message.toLowerCase();
  if (m.includes("another debugger") || m.includes("already attached")) return "already-attached";
  if (m.includes("no tab with given id") || m.includes("cannot find tab") || m.includes("tab not found")) {
    return "tab-gone";
  }
  if (m.includes("cannot attach") || m.includes("not attached") || m.includes("inspected target")) {
    return "unattachable";
  }
  // Unknown failures are treated conservatively as "unattachable": degraded
  // read-only with a throttled retry per operation. Restricted targets (e.g.
  // chrome:// pages reject content-level CDP commands at SEND time, not at
  // attach time) surface as tool errors, not here.
  return "unknown";
}
