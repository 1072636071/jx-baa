import { LitElement, css, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { AssetInfo, HttpApi, LogPage, SessionEvent } from "./lib/server-api";

/** One row of the exported timeline long-image. */
interface PngRow {
  kind: "step" | "intervention";
  ok?: boolean;
  title: string;
  target: string;
  ts: string;
  thumb: HTMLImageElement | null;
}

/** A begin/end pair collapsed into one timeline step. */
export interface TimelineStep {
  id: string;
  tool: string;
  ts: string;
  params: Record<string, unknown>;
  outcome: unknown;
  ok: boolean;
  /** Screenshot assets produced while this step ran (for the thumbnail). */
  shots: string[];
}

interface Note {
  stepId: string;
  text: string;
  ts: string;
}

/** The diagnostic page: reads a session log via the read-only endpoint. */
@customElement("jx-timeline-view")
export class JxTimelineView extends LitElement {
  @property({ attribute: false }) api!: HttpApi;
  @property({ attribute: false }) sessionId!: string;
  @property({ attribute: false }) onBack!: () => void;

  @state() private steps: TimelineStep[] = [];
  @state() private interventions: SessionEvent[] = [];
  @state() private assets: AssetInfo[] = [];
  @state() private notes: Note[] = [];
  @state() private noteDrafts = new Map<string, string>();
  @state() private error = "";
  @state() private loading = true;
  @state() private expanded = new Set<string>();
  @state() private busyExport = false;

  private timer: number | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    // Poll while the session is open (PRD v1 real-time: polling).
    this.timer = window.setInterval(() => void this.refresh(), 2000);
    void this.refresh();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  static readonly styles = css`
    :host {
      display: block;
      min-height: 100vh;
      font: 14px/1.5 system-ui, sans-serif;
      color: #e6e8ee;
      background: #101216;
      padding: 20px;
      box-sizing: border-box;
    }
    nav {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-bottom: 16px;
    }
    nav button {
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid #333a46;
      background: #1b212b;
      color: inherit;
      cursor: pointer;
    }
    nav button.export {
      margin-left: auto;
      border-color: #235c3a;
      background: #14221a;
      color: #7be0a0;
    }
    nav button.export:disabled {
      opacity: 0.5;
      cursor: default;
    }
    h2 {
      margin: 0;
      font-size: 16px;
      color: #9aa3b2;
      font-weight: 500;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .step {
      border: 1px solid #232a35;
      border-radius: 10px;
      background: #151922;
      padding: 10px 12px;
      cursor: pointer;
    }
    .step.intervention {
      border-color: #ffb020;
      background: #2a2214;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .badge {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid #333a46;
    }
    .ok {
      color: #7be0a0;
      border-color: #2c5a3e;
    }
    .fail {
      color: #ff7a6a;
      border-color: #5a2c2c;
    }
    .intervention .badge {
      color: #ffd479;
      border-color: #6a5610;
    }
    .name {
      font-weight: 600;
    }
    .target {
      color: #9aa3b2;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex: 1;
    }
    img {
      width: 96px;
      height: 60px;
      object-fit: cover;
      border-radius: 6px;
      background: #0d0f13;
      border: 1px solid #232a35;
    }
    .detail {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid #232a35;
    }
    .detail .full {
      width: 100%;
      height: auto;
      max-height: 420px;
      object-fit: contain;
      background: #0d0f13;
      border: 1px solid #232a35;
      border-radius: 8px;
      margin-bottom: 8px;
    }
    .note {
      display: flex;
      gap: 8px;
      margin-top: 8px;
      align-items: center;
    }
    .note.saved {
      color: #7be0a0;
      font-size: 12px;
      background: #14221a;
      border: 1px solid #235c3a;
      border-radius: 6px;
      padding: 4px 8px;
    }
    .note-input {
      flex: 1;
      padding: 5px 8px;
      border-radius: 6px;
      border: 1px solid #333a46;
      background: #0d0f13;
      color: inherit;
    }
    .note .save {
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid #235c3a;
      background: #14221a;
      color: #7be0a0;
      cursor: pointer;
    }
    pre {
      background: #0d0f13;
      border: 1px solid #232a35;
      border-radius: 6px;
      padding: 8px;
      overflow: auto;
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .placeholder {
      color: #9aa3b2;
      border: 1px dashed #2a313d;
      padding: 24px;
      border-radius: 10px;
    }
  `;

  /** Try to find a round-trippable thumbnail for a step from the screenshot assets. */
  private thumbnailFor(step: TimelineStep): string {
    const shot = step.shots.find((s) => this.assets.some((a) => a.name === s && a.kind === "png"));
    return shot ?? this.assets.find((a) => a.kind === "png")?.name ?? "";
  }

  private toggle(id: string): void {
    const next = new Set(this.expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.expanded = next;
  }

  private renderStep(step: TimelineStep) {
    const shot = this.thumbnailFor(step);
    const url = shot ? this.api.assetUrl(this.sessionId, shot) : "";
    const savedNote = this.noteText(step.id);
    return html`
      <li class="step" @click=${() => this.toggle(step.id)}>
        <div class="row">
          <span class="badge ${step.ok ? "ok" : "fail"}">${step.ok ? "ok" : "fail"}</span>
          <span class="name">${step.tool}</span>
          <span class="target">${this.targetText(step)}</span>
          ${shot ? html`<img src=${url} alt="" loading="lazy" />` : ""}
          <span class="target">${this.timeText(step.ts)}</span>
        </div>
        ${savedNote
          ? html`<div class="note saved"><strong>备注:</strong> ${savedNote}</div>`
          : ""}
        <div class="note">
          <input
            class="note-input"
            placeholder="添加备注…"
            value=${this.noteDrafts.get(step.id) ?? ""}
            @input=${(e: InputEvent) => {
              const next = new Map(this.noteDrafts);
              next.set(step.id, String((e.target as HTMLInputElement).value));
              this.noteDrafts = next;
            }}
            @click=${(e: Event) => e.stopPropagation()}
          />
          ${this.noteDrafts.get(step.id)?.trim()
            ? html`<button class="save" @click=${(e: Event) => { e.stopPropagation(); void this.saveNote(step.id); }}>保存</button>`
            : ""}
        </div>
        ${this.expanded.has(step.id)
          ? html`
              <div class="detail">
                ${shot
                  ? html`<img class="full" src=${this.api.assetUrl(this.sessionId, shot)} alt="" loading="lazy" />`
                  : ""}
                <pre>params: ${JSON.stringify(step.params, null, 2)}\n\noutcome: ${JSON.stringify(step.outcome, null, 2)}</pre>
              </div>
            `
          : ""}
      </li>
    `;
  }

  private renderIntervention(ev: SessionEvent) {
    return html`
      <li class="step intervention">
        <div class="row">
          <span class="badge">接管</span>
          <span class="name">人工接管</span>
          <span class="target">${ev.reason}</span>
        </div>
      </li>
    `;
  }

  private targetText(step: TimelineStep): string {
    const p = step.params;
    const target = p.url ?? p.text ?? p.elementId ?? p.action;
    return typeof target === "string" ? target : "";
  }

  private timeText(ts: string): string {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toLocaleTimeString();
  }

  render() {
    return html`
      <nav>
        <button @click=${this.onBack}>← sessions</button>
        <h2>${this.sessionId}</h2>
        <button
          class="export"
          ?disabled=${this.busyExport}
          @click=${() => void this.exportZip()}
        >export ZIP</button>
        <button
          class="export"
          ?disabled=${this.busyExport}
          @click=${() => void this.exportLongImage()}
        >export PNG</button>
      </nav>
      ${this.error ? html`<div class="placeholder">${this.error}</div>` : ""}
      ${this.loading && this.steps.length === 0
        ? html`<div class="placeholder">loading timeline…</div>`
        : html`
            <ul>
              ${this.interventions.map((ev) => this.renderIntervention(ev))}
            </ul>
            <ul>
              ${this.steps.map((s) => this.renderStep(s))}
            </ul>
            ${this.steps.length === 0 && this.interventions.length === 0
              ? html`<div class="placeholder">No tool activity recorded in this session yet.</div>`
              : ""}
          `}
    `;
  }

  private async refresh(): Promise<void> {
    try {
      const [page, assets, notes] = await Promise.all([
        this.api.readLog(this.sessionId, 0, 1000),
        this.api.listAssets(this.sessionId),
        this.api.readNotes(this.sessionId),
      ]);
      this.assets = assets;
      this.steps = buildTimeline(page);
      this.interventions = page.events.filter((e) => e.kind === "intervention");
      this.notes = notes;
      this.loading = false;
      this.error = "";
    } catch (err) {
      this.error = String(err);
      this.loading = false;
    }
  }

  private async saveNote(stepId: string): Promise<void> {
    const text = this.noteDrafts.get(stepId)?.trim() ?? "";
    if (!text) return;
    try {
      await this.api.writeNote(this.sessionId, stepId, text);
      const next = new Map(this.noteDrafts);
      next.delete(stepId);
      this.noteDrafts = next;
      await this.refresh();
    } catch (err) {
      this.error = `note save failed: ${String(err)}`;
    }
  }

  private noteText(stepId: string): string {
    return this.notes.find((n) => n.stepId === stepId)?.text ?? "";
  }

  /** Download the session's self-contained ZIP (log + notes + assets). */
  private async exportZip(): Promise<void> {
    this.busyExport = true;
    this.error = "";
    try {
      await this.api.exportZip(this.sessionId);
    } catch (err) {
      this.error = `ZIP export failed: ${String(err)}`;
    } finally {
      this.busyExport = false;
    }
  }

  /** Render the timeline (steps + intervention markers + thumbnails) to a PNG long-image. */
  private async exportLongImage(): Promise<void> {
    this.busyExport = true;
    this.error = "";
    try {
      const rows: PngRow[] = [];
      for (const iv of this.interventions) {
        rows.push({
          kind: "intervention",
          title: "人工接管",
          target: typeof iv.reason === "string" ? iv.reason : "",
          ts: iv.ts,
          thumb: null,
        });
      }
      for (const s of this.steps) {
        const shot = this.thumbnailFor(s);
        let thumb: HTMLImageElement | null = null;
        if (shot) thumb = await loadImage(await this.api.fetchAssetDataUrl(this.sessionId, shot));
        rows.push({
          kind: "step",
          ok: s.ok,
          title: s.tool,
          target: this.targetText(s),
          ts: s.ts,
          thumb,
        });
      }
      const dataUrl = renderTimelinePng(this.sessionId, rows);
      downloadDataUrl(dataUrl, `${this.sessionId}-timeline.png`);
    } catch (err) {
      this.error = `PNG export failed: ${String(err)}`;
    } finally {
      this.busyExport = false;
    }
  }
}

/** Collapse begin/end pairs into ordered steps; unpaired events become their own step. */
export function buildTimeline(page: LogPage): TimelineStep[] {
  const steps: TimelineStep[] = [];
  const byId = new Map<string, TimelineStep>();
  for (const ev of page.events) {
    if (ev.kind === "tool.begin") {
      const step: TimelineStep = {
        id: String(ev.id),
        tool: String(ev.tool),
        ts: ev.ts,
        params: (ev as Record<string, unknown>).params as Record<string, unknown>,
        outcome: undefined,
        ok: true,
        shots: [],
      };
      // A screenshot produced later in this step lands in the thumbnail pool.
      byId.set(step.id, step);
      steps.push(step);
    } else if (ev.kind === "tool.end") {
      const step = byId.get(String(ev.id));
      if (step) {
        step.ok = Boolean((ev as Record<string, unknown>).ok);
        step.outcome = (ev as Record<string, unknown>).outcome;
        byId.delete(String(ev.id));
        // A screenshot tool records its produced asset name in the outcome;
        // surface it as the step's thumbnail.
        const assetName = extractAssetName((ev as Record<string, unknown>).outcome);
        if (assetName && !step.shots.includes(assetName)) step.shots.push(assetName);
      }
    } else if (ev.kind === "page") {
      const data = (ev as Record<string, unknown>).data as Record<string, unknown> | undefined;
      const assetName = data?.assetName;
      if (typeof assetName === "string") {
        const last = steps[steps.length - 1];
        if (last && !last.shots.includes(assetName)) last.shots.push(assetName);
      }
    }
  }
  return steps;
}

/** Pull an asset filename out of a tool outcome's result object if present. */
function extractAssetName(outcome: unknown): string | undefined {
  if (!outcome || typeof outcome !== "object") return undefined;
  const rec = outcome as Record<string, unknown>;
  const maybe = rec.assetName;
  if (typeof maybe === "string") return maybe;
  const result = rec.result;
  if (result && typeof result === "object") {
    const rn = (result as Record<string, unknown>).assetName;
    if (typeof rn === "string") return rn;
  }
  return undefined;
}

/** Load an image (data URL) into a drawable HTMLImageElement. */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("could not load image for timeline export"));
    img.src = src;
  });
}

/** Trigger a browser download for a data URL. */
function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Rasterise the timeline to a PNG long-image via an offscreen Canvas 2D. This is
 * the M3 "PNG 长图由前端画布渲染生成" surface — every row is drawn manually so
 * the export carries the same audit story as the on-screen view (begin/end ok or
 * fail, capture thumbnails, and intervention markers). Thumbnails come in as
 * data URLs, so the canvas is never tainted by a cross-origin `<img>`.
 */
function renderTimelinePng(sessionId: string, rows: PngRow[], width = 760): string {
  const pad = 18;
  const headerH = 46;
  const rowH = 74;
  const thumbW = 104;
  const thumbH = 60;
  const height = headerH + rows.length * rowH + pad;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d context unavailable");

  ctx.fillStyle = "#101216";
  ctx.fillRect(0, 0, width, height);

  // Header / session id.
  ctx.fillStyle = "#e6e8ee";
  ctx.font = "bold 16px system-ui, sans-serif";
  ctx.fillText(sessionId, pad, pad + 14);
  ctx.fillStyle = "#39414d";
  ctx.fillRect(0, headerH - 1, width, 1);

  let y = headerH;
  for (const row of rows) {
    // Card background.
    ctx.fillStyle = row.kind === "intervention" ? "#2a2214" : "#151922";
    ctx.fillRect(pad - 8, y, width - pad * 2, rowH - 4);

    // Badge.
    const badge = row.kind === "intervention" ? "接管" : row.ok ? "ok" : "fail";
    ctx.fillStyle = row.kind === "intervention" ? "#ffd479" : row.ok ? "#7be0a0" : "#ff7a6a";
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.fillText(badge, pad, y + 26);

    // Title.
    ctx.fillStyle = "#e6e8ee";
    ctx.font = "600 14px system-ui, sans-serif";
    ctx.fillText(row.title, pad + 46, y + 26);

    // Target (truncated).
    ctx.fillStyle = "#9aa3b2";
    ctx.font = "13px system-ui, sans-serif";
    const targetMax = width - pad * 2 - thumbW - 56;
    const clamped = clampText(ctx, row.target, targetMax);
    ctx.fillText(clamped, pad + 46, y + 46);

    // Time.
    ctx.fillStyle = "#9aa3b2";
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText(new Date(row.ts).toLocaleTimeString(), pad, y + rowH - 10);

    // Thumbnail.
    if (row.thumb) {
      const tx = width - pad - thumbW;
      ctx.drawImage(row.thumb, tx, y + 5, thumbW, thumbH);
    }
    y += rowH;
  }

  return canvas.toDataURL("image/png");
}

/** Truncate text with an ellipsis so it fits the available column width. */
function clampText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth || maxWidth < 16) return text;
  let out = text;
  while (out.length > 0 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}