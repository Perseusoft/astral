import type { Rect, Size } from './panel-layout';
import type { PanelSnap } from './panel-snap';

/**
 * Keep panels inside the canvas when the canvas shrinks (or when a saved layout
 * was made on a bigger window).
 *
 * Panel geometry is stored in px, so nothing moved a free panel when the window
 * got smaller: only snapped panels were re-laid out. A maximized panel is a
 * plain 0,0,canvas-size box, so it kept the old size too and its right side
 * went past the visible edge.
 */

/** Smallest a panel may be made; mirrors the floor in `resizePanel`. */
export const PANEL_MIN: Size = { width: 280, height: 200 };

export interface ClampablePanel {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  snap?: PanelSnap | null;
  hidden?: boolean;
  minimized?: boolean;
}

/** A panel that filled the previous canvas exactly (what maximize produces). */
function filled(p: ClampablePanel, prev: Size): boolean {
  return (
    Math.abs(p.x) <= 1 &&
    Math.abs(p.y) <= 1 &&
    Math.abs(p.width - prev.width) <= 1 &&
    Math.abs(p.height - prev.height) <= 1
  );
}

/**
 * New geometry for every panel that is out of bounds, plus every panel that
 * was filling the previous canvas (it follows the canvas, growing as well as
 * shrinking). Snapped panels are skipped: `layoutSnapped` owns them.
 *
 * Order: shrink to the canvas but never below the minimum, then move in. If the
 * canvas is smaller than the minimum the panel stays at the minimum at 0,0.
 */
export function clampPanels(
  panels: readonly ClampablePanel[],
  canvas: Size,
  prevCanvas: Size | null = null,
): Array<{ id: string; rect: Rect }> {
  const out: Array<{ id: string; rect: Rect }> = [];
  for (const p of panels) {
    if (p.snap && !p.hidden && !p.minimized) continue;
    let rect: Rect;
    if (prevCanvas && !p.minimized && filled(p, prevCanvas)) {
      rect = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    } else {
      const width = Math.max(PANEL_MIN.width, Math.min(p.width, canvas.width));
      // A minimized panel is drawn 36px tall whatever its stored height.
      const height = Math.max(PANEL_MIN.height, Math.min(p.height, canvas.height));
      const visibleH = p.minimized ? 36 : height;
      rect = {
        width,
        height,
        x: Math.max(0, Math.min(p.x, canvas.width - width)),
        y: Math.max(0, Math.min(p.y, canvas.height - visibleH)),
      };
    }
    if (rect.x !== p.x || rect.y !== p.y || rect.width !== p.width || rect.height !== p.height) {
      out.push({ id: p.id, rect });
    }
  }
  return out;
}
