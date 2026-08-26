import type { CsRequest, CsResponse } from "../lib/cs-protocol";

/** Send one internal request to the page's content script, injecting it first if missing. */
export async function csRequest<T extends CsResponse>(tabId: number, req: CsRequest): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, req)) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/receiving end does not exist|could not establish connection/i.test(message)) {
      throw error;
    }
    // Page loaded before the extension was (re)loaded — inject once and retry.
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return (await chrome.tabs.sendMessage(tabId, req)) as T;
  }
}
