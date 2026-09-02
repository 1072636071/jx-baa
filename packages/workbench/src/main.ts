import { LitElement, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import "./canvas-view";
import "./timeline-view";
import type { CanvasTarget } from "./canvas-view";
import { type AssetInfo, HttpApi, type SessionMeta } from "./lib/server-api";

type View =
  | { kind: "sessions" }
  | { kind: "health" }
  | { kind: "captures"; sessionId: string }
  | { kind: "timeline"; sessionId: string }
  | { kind: "canvas"; target: CanvasTarget };

/**
 * Workbench shell. Two concerns:
 *   - a thin nav between Health (the M0 check) and the M2 session views
 *   - it never touches the engine directly — the canvas view does that.
 * The engine dependency boundary (ADR-0002) is `src/lib/annot-engine.ts`.
 */
@customElement("jx-app")
export class JxApp extends LitElement {
  @state() private serverUrl = "http://127.0.0.1:8944";
  @state() private health = "checking…";
  @state() private view: View = { kind: "sessions" };
  @state() private sessions: SessionMeta[] = [];
  @state() private assets: AssetInfo[] = [];
  @state() private sessionLabel = "";
  @state() private error = "";
  @state() private loading = false;

  private api(): HttpApi {
    return HttpApi.fromConfig(this.serverUrl);
  }

  static readonly styles = css`
    :host {
      display: block;
      min-height: 100vh;
      font: 14px/1.55 system-ui, sans-serif;
      color: #e6e8ee;
      background: radial-gradient(1200px 500px at 20% -10%, #1c2230 0%, #101216 60%);
      padding: 32px clamp(16px, 6vw, 80px);
      box-sizing: border-box;
    }
    header {
      display: flex;
      align-items: baseline;
      gap: 12px;
      margin-bottom: 6px;
    }
    h1 {
      font-size: 22px;
      margin: 0;
      letter-spacing: 0.02em;
    }
    .badge {
      font-size: 11px;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid #333a46;
      color: #9aa3b2;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    nav {
      display: flex;
      gap: 8px;
      margin: 16px 0;
      flex-wrap: wrap;
      align-items: center;
    }
    nav button {
      padding: 6px 14px;
      border-radius: 8px;
      border: 1px solid #333a46;
      background: #1b212b;
      color: #e6e8ee;
      cursor: pointer;
    }
    nav button.active {
      border-color: #ff5a3c;
      background: #2a211f;
    }
    .error {
      color: #ff7a6a;
      padding: 8px 0;
    }
    .server {
      margin-left: auto;
      display: flex;
      gap: 8px;
      align-items: center;
      font-size: 12px;
    }
    .server input {
      width: 220px;
      padding: 5px 8px;
      border-radius: 8px;
      border: 1px solid #333a46;
      background: #161a21;
      color: inherit;
    }
    .list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
      gap: 16px;
      margin-top: 12px;
    }
    .card {
      border: 1px solid #232a35;
      border-radius: 12px;
      padding: 14px;
      background: #151922;
      cursor: pointer;
    }
    .card:hover {
      border-color: #3a4a63;
    }
    .card img {
      width: 100%;
      aspect-ratio: 4 / 3;
      object-fit: cover;
      border-radius: 8px;
      background: #0d0f13;
    }
    .card .name {
      margin-top: 8px;
      font-size: 13px;
      word-break: break-all;
    }
    .card .kind {
      font-size: 11px;
      color: #9aa3b2;
      text-transform: uppercase;
    }
    .card .actions {
      display: flex;
      gap: 8px;
      margin-top: 10px;
    }
    .card .actions button {
      padding: 4px 10px;
      border-radius: 7px;
      border: 1px solid #333a46;
      background: #1b212b;
      color: inherit;
      cursor: pointer;
      font-size: 12px;
    }
    .card .actions button.danger {
      border-color: #5a2c2c;
      color: #ff7a6a;
    }
    .placeholder {
      color: #9aa3b2;
      margin-top: 12px;
      border: 1px dashed #2a313d;
      padding: 24px;
      border-radius: 12px;
    }
    pre {
      margin-top: 18px;
      padding: 14px;
      border-radius: 10px;
      background: #14171d;
      border: 1px solid #232a35;
      white-space: pre-wrap;
      word-break: break-all;
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    const override = new URLSearchParams(window.location.search).get("server");
    if (override) this.serverUrl = override;
    window.setInterval(() => void this.refreshHealth(), 5000);
    void this.refreshHealth();
    void this.refreshSessions();
  }

  private async refreshHealth(): Promise<void> {
    try {
      const res = await fetch(`${this.serverUrl}/api/health`);
      const body = (await res.json()) as unknown;
      this.health = JSON.stringify(body, null, 2);
    } catch {
      this.health = "local-server unreachable — start it with: pnpm --filter @jx-baa/local-server dev";
    }
  }

  private async refreshSessions(): Promise<void> {
    this.loading = true;
    this.error = "";
    try {
      this.sessions = await this.api().listSessions();
      this.sessionLabel = this.sessions[0]?.id ?? "";
    } catch (err) {
      this.error = String(err);
    } finally {
      this.loading = false;
    }
  }

  private async openSession(sessionId: string): Promise<void> {
    this.view = { kind: "captures", sessionId };
    this.error = "";
    this.loading = true;
    try {
      this.sessionLabel = sessionId;
      this.assets = await this.api().listAssets(sessionId);
    } catch (err) {
      this.error = String(err);
      this.assets = [];
    } finally {
      this.loading = false;
    }
  }

  private openCanvas(asset: AssetInfo): void {
    const kind = asset.kind === "png" || asset.kind === "jpeg" ? asset.kind : "svg";
    this.view = {
      kind: "canvas",
      target: { sessionId: this.sessionLabel, assetName: asset.name, assetKind: kind },
    };
  }

  private onUrlChange(e: Event): void {
    this.serverUrl = (e.target as HTMLInputElement).value.trim();
    void this.refreshSessions();
  }

  private backToSessions = (): void => {
    this.view = { kind: "sessions" };
    void this.refreshSessions();
  };

  private renderSessions() {
    return html`
      <div class="list">
        ${this.sessions.map(
          (s) => html`
            <div class="card" @click=${() => void this.openSession(s.id)}>
              <div class="name">${s.id}</div>
              <div class="kind">${s.createdAt} · ${s.eventCount} events · ${s.assetCount} assets</div>
              <div class="actions">
                <button
                  @click=${(e: Event) => {
                    e.stopPropagation();
                    void this.openTimeline(s.id);
                  }}
                >timeline</button>
                <button
                  @click=${(e: Event) => {
                    e.stopPropagation();
                    void this.openSession(s.id);
                  }}
                >captures</button>
                <button
                  class="danger"
                  @click=${(e: Event) => {
                    e.stopPropagation();
                    void this.deleteSession(s.id);
                  }}
                >delete</button>
              </div>
            </div>
          `,
        )}
      </div>
      ${this.sessions.length === 0 && !this.loading
        ? html`<div class="placeholder">No co-driving sessions found on the server yet.</div>`
        : ""}
    `;
  }

  private async openTimeline(sessionId: string): Promise<void> {
    this.view = { kind: "timeline", sessionId };
    this.sessionLabel = sessionId;
    this.error = "";
  }

  private async deleteSession(sessionId: string): Promise<void> {
    if (sessionId === this.sessionLabel && this.view.kind !== "sessions") return;
    try {
      await this.api().deleteSession(sessionId);
      await this.refreshSessions();
    } catch (err) {
      this.error = String(err);
    }
  }

  private renderTimeline(sessionId: string) {
    return html`
      <jx-timeline-view
        .api=${this.api()}
        .sessionId=${sessionId}
        .onBack=${this.backToSessions}
      ></jx-timeline-view>
    `;
  }

  private renderCaptures() {
    return html`
      <nav>
        <button @click=${this.backToSessions}>← sessions</button>
        <span style="color:#9aa3b2">${this.sessionLabel}</span>
      </nav>
      <div class="list">
        ${this.assets.map(
          (a) => html`
            <div class="card" @click=${() => this.openCanvas(a)}>
              ${a.kind === "svg"
                ? html`<div style="height:120px;display:flex;align-items:center;justify-content:center;background:#0d0f13;border-radius:8px;color:#9aa3b2">editable SVG</div>`
                : html`<img src=${this.api().assetUrl(this.sessionLabel, a.name)} alt="" loading="lazy" />`}
              <div class="name">${a.name}</div>
              <div class="kind">${a.kind}</div>
            </div>
          `,
        )}
      </div>
      ${this.assets.length === 0 && !this.loading
        ? html`<div class="placeholder">This session has no screenshot assets yet — run the bridge to capture one.</div>`
        : ""}
    `;
  }

  private renderCanvas(target: CanvasTarget) {
    return html`
      <jx-canvas-view
        .api=${this.api()}
        .target=${target}
        .onBack=${this.backToSessions}
      ></jx-canvas-view>
    `;
  }

  render() {
    return html`
      <header>
        <h1>jx-baa workbench</h1>
        <span class="badge">M2</span>
        <div class="server">
          <label style="font-size:11px;color:#9aa3b2">server</label>
          <input .value=${this.serverUrl} @change=${this.onUrlChange} />
        </div>
      </header>

      ${
        this.view.kind === "canvas"
          ? this.renderCanvas(this.view.target)
          : this.view.kind === "timeline"
            ? this.renderTimeline(this.view.sessionId)
            : html`
              <nav>
                <button
                  class=${this.view.kind === "sessions" ? "active" : ""}
                  @click=${() => {
                    this.view = { kind: "sessions" };
                    void this.refreshSessions();
                  }}
                >
                  sessions
                </button>
                <button
                  class=${this.view.kind === "health" ? "active" : ""}
                  @click=${() => {
                    this.view = { kind: "health" };
                  }}
                >
                  health
                </button>
              </nav>
              ${this.error ? html`<div class="error">${this.error}</div>` : ""}
              ${this.loading
                ? html`<div class="placeholder">loading…</div>`
                : this.view.kind === "health"
                  ? html`<pre>/api/health → ${this.health}</pre>`
                  : this.view.kind === "captures"
                    ? this.renderCaptures()
                    : this.renderSessions()}
            `
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "jx-app": JxApp;
  }
}

document.getElementById("app")?.append(document.createElement("jx-app"));