const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

interface StatusSnapshot {
  status: "idle" | "connecting" | "connected" | "error";
  detail: string;
}

function render(snapshot: StatusSnapshot | undefined): void {
  if (!snapshot) {
    $("status-text").textContent = "service worker asleep — click Connect to wake it";
    return;
  }
  const dot = document.querySelector<HTMLElement>(".dot");
  if (dot) dot.className = `dot ${snapshot.status}`;
  $("status-text").textContent = `${snapshot.status}: ${snapshot.detail}`;
}

async function refresh(): Promise<void> {
  try {
    const snapshot = (await chrome.runtime.sendMessage({ kind: "STATUS" })) as StatusSnapshot | undefined;
    render(snapshot);
  } catch {
    render(undefined);
  }
}

$("pair").addEventListener("click", () => {
  const serverUrl = ($("server-url") as HTMLInputElement).value.trim();
  const code = ($("pairing-code") as HTMLInputElement).value.trim();
  void chrome.runtime
    .sendMessage({ kind: "PAIR", serverUrl, code })
    .then((res) => render(res as StatusSnapshot | undefined));
});

$("stop").addEventListener("click", () => {
  void chrome.runtime
    .sendMessage({ kind: "DISCONNECT" })
    .then((res) => render(res as StatusSnapshot | undefined));
});

void refresh();
setInterval(() => void refresh(), 1500);
