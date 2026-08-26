import { RelayClient, storageSet } from "./lib/relay-client";

const client = new RelayClient((msg) => console.log("[jx-baa]", msg));

// Top-level synchronous registration is mandatory so events wake the SW reliably.
chrome.runtime.onInstalled.addListener(() => client.start());
chrome.runtime.onStartup.addListener(() => client.start());
client.start();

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
