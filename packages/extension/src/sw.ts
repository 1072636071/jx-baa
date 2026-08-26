import { KernelSession } from "./kernel/kernel-session";
import { httpAdminBase, uploadAsset } from "./lib/assets";
import { executeTool } from "./lib/kernel-tools";
import { RelayClient, storageSet } from "./lib/relay-client";

// Kernel event listeners (debugger onDetach/onEvent, tabs.onRemoved) must be
// registered synchronously at SW top-level — MV3 wake/restart rule.
const kernel = new KernelSession((msg) => console.log(`[jx-baa] ${msg}`));
kernel.install();

const client = new RelayClient({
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

chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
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
    default:
      return false;
  }
});
