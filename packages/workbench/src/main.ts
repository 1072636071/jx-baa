import { LitElement, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";

/**
 * M0 placeholder shell. The real workbench grows here across milestones:
 * session timeline (M1), annotation canvas on the inherited annot-jx engine (M2),
 * export flows (M3). See docs/adr/0002 before adding engine dependencies.
 */
@customElement("jx-app")
export class JxApp extends LitElement {
  @state() private serverUrl = "http://127.0.0.1:8944";
  @state() private health = "checking…";

  static readonly styles = css`
    :host {
      display: block;
      min-height: 100vh;
      font: 14px/1.55 system-ui, sans-serif;
      color: #e6e8ee;
      background: radial-gradient(1200px 500px at 20% -10%, #1c2230 0%, #101216 60%);
      padding: 40px clamp(16px, 6vw, 80px);
      box-sizing: border-box;
    }
    header {
      display: flex;
      align-items: baseline;
      gap: 12px;
      margin-bottom: 8px;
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
    p.lead {
      color: #9aa3b2;
      max-width: 68ch;
      margin-top: 0;
    }
    label {
      display: block;
      font-size: 11px;
      color: #9aa3b2;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      margin-bottom: 4px;
    }
    input {
      width: 340px;
      max-width: 100%;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid #333a46;
      background: #161a21;
      color: inherit;
      font-size: 13px;
    }
    pre {
      margin-top: 18px;
      padding: 14px;
      border-radius: 10px;
      background: #14171d;
      border: 1px solid #232a35;
      white-space: pre-wrap;
      word-break: break-all;
      min-height: 42px;
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    void this.refresh();
    window.setInterval(() => void this.refresh(), 3000);
  }

  private async refresh(): Promise<void> {
    try {
      const response = await fetch(`${this.serverUrl}/api/health`);
      const body = (await response.json()) as unknown;
      this.health = JSON.stringify(body, null, 2);
    } catch {
      this.health = "local-server unreachable — start it with: pnpm --filter @jx-baa/local-server dev";
    }
  }

  private onUrlChange(event: Event): void {
    this.serverUrl = (event.target as HTMLInputElement).value.trim();
    void this.refresh();
  }

  render() {
    return html`
      <header>
        <h1>jx-baa workbench</h1>
        <span class="badge">M0 placeholder</span>
      </header>
      <p class="lead">
        Human-agent co-driving sessions live here. The timeline, capture wall and annotation
        canvas arrive over M1–M3; the annotation engine is inherited from annot-jx packages
        (see docs/adr/0002).
      </p>
      <label for="server">local server</label>
      <input id="server" .value=${this.serverUrl} @change=${this.onUrlChange} />
      <pre>/api/health → ${this.health}</pre>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "jx-app": JxApp;
  }
}

document.getElementById("app")?.append(document.createElement("jx-app"));
