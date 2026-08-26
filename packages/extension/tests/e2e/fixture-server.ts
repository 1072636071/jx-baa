// Deterministic co-driving target page for the jx-baa e2e suite.
// Plain node:http (no deps) — the extension only operates on http(s) tabs.
import { type Server, createServer } from "node:http";

const PORT = Number(process.env.JX_BAA_FIXTURE_PORT ?? 3110);

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>jx-baa e2e fixture</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; }
    header { background: #2456a6; color: #fff; padding: 16px 24px; }
    main { padding: 24px; max-width: 720px; }
    .tall { height: 2600px; background: linear-gradient(#fdfdfd, #dbe7ff); margin-top: 24px; padding: 16px; }
    button { padding: 8px 14px; margin: 4px 8px 4px 0; }
    input { padding: 6px 8px; margin-right: 8px; }
    #counter { font-weight: 700; }
    #form-status { color: #1c7c3c; }
  </style>
</head>
<body>
  <header><h1 id="page-title">jx-baa kernel fixture</h1></header>
  <main>
    <p id="intro">Deterministic page exercising the chrome.debugger kernel end to end.</p>

    <section aria-label="Counter section">
      <button id="increment" type="button">Increment</button>
      <span>Count: <span id="counter">0</span></span>
    </section>

    <section aria-label="Input section">
      <label for="name-input">Name</label>
      <input id="name-input" type="text" placeholder="Type a name" />
      <form id="submit-form">
        <label for="query-input">Query</label>
        <input id="query-input" type="text" placeholder="Press Enter to submit" />
        <output id="form-status"></output>
      </form>
    </section>

    <section aria-label="Observation section">
      <button id="log-info" type="button">Emit console log</button>
      <button id="log-warn" type="button">Emit console warning</button>
      <button id="log-error" type="button">Emit console error</button>
      <button id="do-fetch" type="button">Fetch data</button>
    </section>

    <a id="docs-link" href="#docs-anchor">Documentation link</a>

    <section class="tall"><h2>Tall section for full-page capture</h2></section>
  </main>
  <script>
    let n = 0;
    document.getElementById("increment").addEventListener("click", () => {
      n += 1;
      document.getElementById("counter").textContent = String(n);
    });
    document.getElementById("log-info").addEventListener("click", () => console.log("fixture-info-message", { n }));
    document.getElementById("log-warn").addEventListener("click", () => console.warn("fixture-warning-message"));
    document.getElementById("log-error").addEventListener("click", () => console.error("fixture-error-message"));
    document.getElementById("do-fetch").addEventListener("click", async () => {
      const res = await fetch("/api/data");
      window.__fetchResult = await res.json();
    });
    document.getElementById("submit-form").addEventListener("submit", (event) => {
      event.preventDefault();
      document.getElementById("form-status").textContent =
        "submitted:" + document.getElementById("query-input").value;
    });
  </script>
</body>
</html>
`;

export function startFixtureServer(port = PORT): Promise<Server> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if (req.url === "/api/data") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ n: 42, source: "fixture" }));
        return;
      }
      if (req.url === "/healthz") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGE);
    });
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
