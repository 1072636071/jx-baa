/**
 * Thin adapter over the inherited annot-jx annotation engine (ADR-0002 / D17).
 *
 * This is the ONLY place in jx-baa that touches the engine surface. It owns:
 *   - mounting a CanvasManager onto a host element with a base image
 *   - the four basic tools + a minimal property bar (colour / width / font size)
 *   - undo/redo via History
 *   - SVG / PNG export surfaces
 *   - hydrating a previous-editable SVG back into a live canvas
 *
 * It never modifies upstream packages — every engine detail is wrapped here.
 */
import {
  CanvasManager,
  History,
  exportSVGString,
  getPngDataUrl,
} from "@ingcreators/annot-editor";
import type { ToolOptions } from "@ingcreators/annot-editor";
import { ArrowTool } from "@ingcreators/annot-editor/tools/arrow-tool";
import { ShapeTool } from "@ingcreators/annot-editor/tools/shape-tool";
import { TextTool } from "@ingcreators/annot-editor/tools/text-tool";

const SVG_NS = "http://www.w3.org/2000/svg";

export type ToolName = "select" | "rect" | "ellipse" | "arrow" | "text";

/** Default draw style shared by every tool; the property bar mutates it. */
export const DEFAULT_STYLE: ToolOptions = {
  strokeColor: "#ff5a3c",
  strokeWidth: 3,
  strokeDasharray: "none",
  fillColor: "rgba(255,90,60,0.12)",
  fillOpacity: 0.12,
  shapeType: "rect",
  textVariant: "plain",
  fontSize: 18,
  fontFamily: "sans",
};

export interface AnnotSession {
  readonly canvas: CanvasManager;
  setActiveTool(name: ToolName): void;
  setStyle(patch: Partial<ToolOptions>): void;
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Serialise the editable full SVG (base image + annotations + version stamp). */
  exportSvg(): string;
  /** Rasterise the full SVG to a PNG data URL for export / saving a flat copy. */
  exportPng(): Promise<string>;
  /** Import annotations from a previously-saved edited SVG. */
  hydrate(svgText: string): void;
  destroy(): void;
}

function dimensionOf(imageDataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("failed to load base image"));
    img.src = imageDataUrl;
  });
}

export async function createAnnotSession(
  host: HTMLElement,
  imageDataUrl: string,
): Promise<AnnotSession> {
  const { width, height } = await dimensionOf(imageDataUrl);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.id = "annot-canvas";
  host.appendChild(svg);

  const canvas = new CanvasManager(svg, imageDataUrl, width, height);
  const history = new History(canvas.annotations);
  history.save();

  const style: ToolOptions = { ...DEFAULT_STYLE };

  function setStyle(patch: Partial<ToolOptions>): void {
    Object.assign(style, patch);
  }

  function setActiveTool(name: ToolName): void {
    canvas.setActiveTool(null);
    if (name === "select") return;

    const define = (tool: ShapeTool | ArrowTool | TextTool) => {
      tool.onShapeComplete = () => {
        // Remain active so the user can stamp several of the same shape.
      };
      canvas.setActiveTool(tool);
    };

    if (name === "rect" || name === "ellipse") {
      style.shapeType = name === "ellipse" ? "ellipse" : "rect";
      define(new ShapeTool(canvas, history, style));
    } else if (name === "arrow") {
      define(new ArrowTool(canvas, history, style));
    } else {
      define(new TextTool(canvas, history, style));
    }
  }

  function hydrate(svgText: string): void {
    const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
    const root = doc.documentElement;
    canvas.annotations.innerHTML = "";
    for (const child of Array.from(root.children)) {
      const tag = child.tagName;
      if (tag === "image" || tag === "defs" || tag === "style") continue;
      if (child.id === "ui-overlay") continue;
      if (child.id === "annotations") {
        for (const annotation of Array.from(child.children)) {
          canvas.annotations.appendChild(doc.importNode(annotation, true));
        }
        continue;
      }
      canvas.annotations.appendChild(doc.importNode(child, true));
    }
    history.save();
  }

  return {
    canvas,
    setActiveTool,
    setStyle,
    undo: () => history.undo(),
    redo: () => history.redo(),
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    exportSvg: () => exportSVGString(canvas),
    exportPng: () => getPngDataUrl(canvas),
    hydrate,
    destroy: () => {
      canvas.destroy();
      host.removeChild(svg);
    },
  };
}

/** Recover the self-contained base image (PNG data URL) embedded in a
 *  previously-saved editable SVG so it can seed a fresh canvas session. */
export function readEditableSvgImage(svgText: string): string {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const image = doc.querySelector<SVGImageElement>("svg > image");
  const href = image?.getAttribute("href") || image?.getAttributeNS("http://www.w3.org/1999/xlink", "href");
  if (!href) throw new Error("saved SVG has no embedded base image");
  return href;
}