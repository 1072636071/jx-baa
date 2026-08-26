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
  /** User clicked the X on the transparency banner — they opted out; NEVER auto re-attach. */
  | "user-opted-out"
  /** DevTools took over the client slot — degrade to read-only until it closes. */
  | "devtools";

export function classifyDetach(reason: string | undefined): DetachKind {
  switch (reason) {
    case "target_closed":
      return "tab-closed";
    case "canceled_by_user":
      return "user-opted-out";
    default:
      // Chrome gives no dedicated reason when DevTools grabs the target;
      // anything else is treated as the DevTools/client-contention case.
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
