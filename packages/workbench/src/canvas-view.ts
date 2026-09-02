import { LitElement, css, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  type AnnotSession,
  DEFAULT_STYLE,
  type ToolName,
  createAnnotSession,
  readEditableSvgImage,
} from "./lib/annot-engine";
import type { HttpApi } from "./lib/server-api";

/** Replace the trailing extension with the annotated-output marker. */
function editableName(name: string, ext: "svg" | "png"): string {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem}.annot.${ext}`;
}

export interface CanvasTarget {
  sessionId: string;
  assetName: string;
  assetKind: "png" | "jpeg" | "svg";
}

/**
 * Annotation canvas view: mounts the inherited annot-jx engine on the selected
 * base image / previously-edited SVG, and hosts a minimal toolbar + property
 * bar (colour / stroke width / font size) + undo/redo + SVG/PNG export.
 */
@customElement("jx-canvas-view")
export class JxCanvasView extends LitElement {
  @property({ attribute: false }) api!: HttpApi;
  @property({ attribute: false }) target!: CanvasTarget;
  @property({ attribute: false }) onBack!: () => void;

  @state() private error = "";
  @state() private busy = false;
  @state() private currentTool: ToolName = "select";
  @state() private status = "";
  @state() private canUndo = false;
  @state() private canRedo = false;
  @state() private strokeColor = DEFAULT_STYLE.strokeColor ?? "#ff5a3c";
  @state() private strokeWidth = DEFAULT_STYLE.strokeWidth ?? 3;
  @state() private fontSize = DEFAULT_STYLE.fontSize ?? 18;

  private session: AnnotSession | null = null;
  private hostRef: HTMLElement | null = null;

  static readonly styles = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100vh;
      background: #101216;
      color: #e6e8ee;
      font: 14px/1.5 system-ui, sans-serif;
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 16px;
      border-bottom: 1px solid #232a35;
      background: #161a21;
      flex-wrap: wrap;
    }
    button {
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid #333a46;
      background: #1b212b;
      color: #e6e8ee;
      cursor: pointer;
      font-size: 13px;
    }
    button:hover:not(:disabled) {
      border-color: #4a5578;
    }
    button.active {
      border-color: #ff5a3c;
      background: #2a211f;
    }
    button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .sep {
      width: 1px;
      height: 22px;
      background: #2a313d;
    }
    label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #9aa3b2;
      margin-right: 4px;
    }
    input[type="color"] {
      width: 34px;
      height: 26px;
      border: 1px solid #333a46;
      border-radius: 6px;
      background: transparent;
      padding: 0;
    }
    input[type="number"] {
      width: 64px;
      padding: 5px 8px;
      border-radius: 8px;
      border: 1px solid #333a46;
      background: #101216;
      color: inherit;
    }
    .host {
      flex: 1;
      overflow: auto;
      position: relative;
      background: #181b21;
    }
    .host svg {
      display: block;
      margin: 24px auto;
      box-shadow: 0 6px 30px rgb(0 0 0 / 0.45);
    }
    .status {
      padding: 8px 16px;
      border-top: 1px solid #232a35;
      color: #9aa3b2;
      font-size: 12px;
      min-height: 20px;
    }
    .status.error {
      color: #ff7a6a;
    }
    .spinner {
      padding: 40px;
      text-align: center;
      color: #9aa3b2;
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    void this.mount();
  }

  disconnectedCallback(): void {
    this.session?.destroy();
    this.session = null;
    super.disconnectedCallback();
  }

  private async mount(): Promise<void> {
    this.busy = true;
    this.error = "";
    try {
      const { sessionId, assetName, assetKind } = this.target;
      if (assetKind === "svg") {
        const svgText = await this.api.fetchAssetText(sessionId, assetName);
        const image = readEditableSvgImage(svgText);
        this.session = await createAnnotSession(this.hostEl(), image);
        this.session.hydrate(svgText);
      } else {
        const dataUrl = await this.api.fetchAssetDataUrl(sessionId, assetName);
        this.session = await createAnnotSession(this.hostEl(), dataUrl);
      }
      this.session.setStyle({
        strokeColor: this.strokeColor,
        strokeWidth: this.strokeWidth,
        fontSize: this.fontSize,
      });
      this.refreshState();
      this.status = `editing ${assetName} — draw with a tool, then Save to keep an editable SVG`;
    } catch (err) {
      this.error = `Failed to open canvas: ${String(err)}`;
    } finally {
      this.busy = false;
    }
  }

  private hostEl(): HTMLElement {
    if (!this.hostRef) {
      const el = this.shadowRoot?.querySelector<HTMLElement>(".host");
      if (!el) throw new Error("canvas host not rendered");
      this.hostRef = el;
    }
    return this.hostRef;
  }

  private refreshState(): void {
    this.canUndo = this.session?.canUndo ?? false;
    this.canRedo = this.session?.canRedo ?? false;
  }

  private pickTool(name: ToolName): void {
    this.currentTool = name;
    this.session?.setActiveTool(name);
  }

  private onColor(e: Event): void {
    this.strokeColor = (e.target as HTMLInputElement).value;
    this.session?.setStyle({ strokeColor: this.strokeColor });
  }
  private onWidth(e: Event): void {
    this.strokeWidth = Number((e.target as HTMLInputElement).value);
    this.session?.setStyle({ strokeWidth: this.strokeWidth });
  }
  private onFontSize(e: Event): void {
    this.fontSize = Number((e.target as HTMLInputElement).value);
    this.session?.setStyle({ fontSize: this.fontSize });
  }

  private undo(): void {
    this.session?.undo();
    this.refreshState();
  }
  private redo(): void {
    this.session?.redo();
    this.refreshState();
  }

  private async save(): Promise<void> {
    if (!this.session) return;
    this.busy = true;
    this.error = "";
    try {
      const svg = this.session.exportSvg();
      const svgPath = await this.api.uploadSvg(editableName(this.target.assetName, "svg"), svg, this.target.sessionId);
      this.status = `saved editable SVG: ${svgPath}`;
    } catch (err) {
      this.error = `Save failed: ${String(err)}`;
    } finally {
      this.busy = false;
    }
  }

  private async export(): Promise<void> {
    if (!this.session) return;
    this.busy = true;
    this.error = "";
    try {
      const svg = this.session.exportSvg();
      const svgPath = await this.api.uploadSvg(editableName(this.target.assetName, "svg"), svg, this.target.sessionId);
      const png = await this.session.exportPng();
      const pngPath = await this.api.uploadImage(
        editableName(this.target.assetName, "png"),
        png,
        this.target.sessionId,
      );
      this.status = `exported: ${svgPath} (editable SVG) + ${pngPath} (PNG)`;
    } catch (err) {
      this.error = `Export failed: ${String(err)}`;
    } finally {
      this.busy = false;
    }
  }

  render() {
    return html`
      <div class="bar">
        <button @click=${this.onBack}>← back</button>
        <span class="sep"></span>
        <button class=${this.currentTool === "select" ? "active" : ""} @click=${() => this.pickTool("select")}>select</button>
        <button class=${this.currentTool === "rect" ? "active" : ""} @click=${() => this.pickTool("rect")}>rect</button>
        <button class=${this.currentTool === "ellipse" ? "active" : ""} @click=${() => this.pickTool("ellipse")}>ellipse</button>
        <button class=${this.currentTool === "arrow" ? "active" : ""} @click=${() => this.pickTool("arrow")}>arrow</button>
        <button class=${this.currentTool === "text" ? "active" : ""} @click=${() => this.pickTool("text")}>text</button>
        <span class="sep"></span>
        <button ?disabled=${!this.canUndo} @click=${this.undo}>undo</button>
        <button ?disabled=${!this.canRedo} @click=${this.redo}>redo</button>
        <span class="sep"></span>
        <label for="stroke-color">color</label>
        <input id="stroke-color" type="color" .value=${this.strokeColor} @input=${this.onColor} />
        <label for="stroke-width">width</label>
        <input id="stroke-width" type="number" min="1" max="50" .value=${this.strokeWidth} @change=${this.onWidth} />
        <label for="font-size">size</label>
        <input id="font-size" type="number" min="8" max="96" .value=${this.fontSize} @change=${this.onFontSize} />
        <span class="sep"></span>
        <button ?disabled=${this.busy || !this.session} @click=${this.save}>save SVG</button>
        <button ?disabled=${this.busy || !this.session} @click=${this.export}>export SVG + PNG</button>
      </div>
      <div class="host"></div>
      <div class="status ${this.error ? "error" : ""}">
        ${this.error || (this.busy ? "working…" : this.status)}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "jx-canvas-view": JxCanvasView;
  }
}