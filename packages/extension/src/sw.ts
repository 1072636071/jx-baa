import { KernelSession } from "./kernel/kernel-session";
import { httpAdminBase, uploadAsset } from "./lib/assets";
import { executeTool } from "./lib/kernel-tools";
import { RelayClient, storageSet } from "./lib/relay-client";

// Banner message kinds (kept as local literals so sw.js does not pull in the
// content-script cs-protocol chunk — importing it here breaks CS messaging).
const BANNER_KIND = {
  getState: "jx-baa-ui-get",
  takeover: "jx-baa-takeover",
  resume: "jx-baa-resume",
  optOut: "jx-baa-opt-out",
  pushState: "jx-baa-ui",
} as const;

// Kernel event listeners (debugger onDetach/onEvent, tabs.onRemoved) must be
// registered synchronously at SW top-level — MV3 wake/restart rule.
// biome-ignore lint/style/useConst: kernel's callback references client before its own declaration (circular init)
let client: RelayClient;
/** Push the given tab's kernel state into its content-script transparency banner. */
function notifyBanner(tabId: number): void {
  void kernel
    .uiState(tabId)
    .then((state) => {
      void chrome.tabs.sendMessage(tabId, { kind: BANNER_KIND.pushState, state }).catch(() => {});
    })
    .catch(() => {});
}
const kernel = new KernelSession(
  (msg) => console.log(`[jx-baa] ${msg}`),
  (reason, tabId) => client.sendIntervention(reason, tabId),
  notifyBanner,
);
kernel.install();

client = new RelayClient({
  log: (msg) => console.log(`[jx-baa] ${msg}`),
  // The third argument is already the HTTP admin base (derived from ws.url).
  handle: async (tool, params, httpBase) =>
    executeTool(tool, params, {
      kernel,
      uploadAsset: (name, dataUrl) => uploadAsset(httpBase, name, dataUrl),
    }),
});

client.start();

// Warm-start hooks: start() is idempotent, these only speed up the first
// connection after install / browser launch.
chrome.runtime.onInstalled.addListener(() => client.start());
chrome.runtime.onStartup.addListener(() => client.start());

type RuntimeMessage = { kind?: string; serverUrl?: string; code?: string };

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  const msg = raw as RuntimeMessage | null;
  switch (msg?.kind) {
    case "PAIR": {
      void (async () => {
        if (typeof msg.serverUrl === "string" && msg.serverUrl.trim().length > 0) {
          await storageSet("serverUrl", msg.serverUrl.trim());
        }
        await storageSet("pendingPairingCode", typeof msg.code === "string" ? msg.code.trim() : "");
        client.kick();
        sendResponse(client.snapshot());
      })();
      return true; // async sendResponse
    }
    case "DISCONNECT": {
      // Report the kill switch to the server BEFORE closing the socket.
      client.sendIntervention("kill-switch");
      client.disconnect();
      // Kill switch: give every debugger session back to the user.
      void kernel.detachAll();
      sendResponse(client.snapshot());
      return false;
    }
    case "STATUS": {
      sendResponse(client.snapshot());
      return false;
    }
    // --- transparency banner (messages originate from content scripts) ------
    case BANNER_KIND.getState: {
      const tabId = sender.tab?.id;
      if (tabId === undefined) {
        sendResponse({ ok: false, error: "no tab" });
        return false;
      }
      void kernel
        .uiState(tabId)
        .then((state) => sendResponse({ ok: true, state }))
        .catch(() => sendResponse({ ok: false }));
      return true; // async sendResponse
    }
    case BANNER_KIND.takeover:
    case BANNER_KIND.resume:
    case BANNER_KIND.optOut: {
      const tabId = sender.tab?.id;
      const action = msg?.kind;
      void (async () => {
        try {
          if (tabId === undefined) {
            sendResponse({ ok: false, error: "no tab" });
            return;
          }
          const fn =
            action === BANNER_KIND.takeover
              ? kernel.takeOver.bind(kernel)
              : action === BANNER_KIND.resume
                ? kernel.resume.bind(kernel)
                : kernel.optOut.bind(kernel);
          await fn(tabId);
          sendResponse({ ok: true });
        } catch (error) {
          kernel.log(`banner action ${action} failed: ${error instanceof Error ? error.message : String(error)}`);
          sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      })();
      return true;
    }
    default:
      return false;
  }
});
