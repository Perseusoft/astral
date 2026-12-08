/**
 * Geometry for HTML that has to coexist with native child webviews.
 *
 * A browser / streaming panel is an OS-level WKWebView positioned over a
 * placeholder div. It paints above every pixel of the main webview's DOM, so
 * z-index cannot put a menu over it. Two things follow, and both are plain
 * rectangle arithmetic kept here so they can be tested without a DOM:
 *
 *  1. **Placement** — open a popup where it does not cross a native webview,
 *     when the window has room for that ({@link placePopup}).
 *  2. **Occlusion** — when it still crosses one, the webviews whose rect
 *     intersects the popup are hidden while it is open
 *     (`store/native-occlusion.ts`); this module only answers "do these two
 *     rectangles overlap" ({@link intersects}).
 *  3. **Live layers** (#166) — where the platform can mask a native webview
 *     (`browser_layer_caps`, macOS), a covered browser panel is not hidden at
 *     all: its webview is stacked in canvas order and masked where HTML in
 *     front of it must show ({@link computeLayers}, sent by
 *     `store/native-layers.ts`). Points 1 and 2 still apply to the platforms
 *     without masks and to streaming panels.
 *
 * All coordinates are CSS pixels in the main window's viewport, which is the
 * same logical-pixel space `browser_tab_set_bounds` takes (Rust uses
 * `LogicalPosition` / `LogicalSize`), so no devicePixelRatio conversion exists
 * anywhere in this path.
 */

/** `x`/`y` top-left, `w`/`h` size — the shape every `browser_tab_*` command takes. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
}

/** A `DOMRect`-like value as a {@link Rect}. */
export function toRect(r: { left: number; top: number; width: number; height: number }): Rect {
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

/** True when the two rectangles share any area. Touching edges do not count. */
export function intersects(a: Rect, b: Rect): boolean {
  if (a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export type PopupSide = 'below-end' | 'below-start' | 'outside-right' | 'outside-left' | 'above-end';

export interface PlacementInput {
  /** The control the popup belongs to. */
  anchor: Rect;
  /** The popup's measured size. */
  size: Size;
  viewport: Size;
  /** The native webview rects currently on screen. */
  obstacles: readonly Rect[];
  /**
   * The frame the anchor lives in (a panel), when there is one. Enables the
   * "beside the panel" candidates, which are the ones that can clear a webview
   * filling that panel's body.
   */
  frame?: Rect;
  /** Distance kept from the window edge. */
  margin?: number;
  /** Distance kept from the anchor / frame. */
  gap?: number;
}

export interface Placement {
  left: number;
  top: number;
  side: PopupSide;
  /** True when no candidate cleared every obstacle; the caller's occluder then hides those it crosses. */
  overlaps: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return hi < lo ? lo : Math.max(lo, Math.min(hi, v));
}

/**
 * Where to open a popup so it does not land on a native webview.
 *
 * Candidates, in order of preference:
 *  1. below the anchor, right-aligned to it — the conventional dropdown;
 *  2. below the anchor, left-aligned;
 *  3. beside the frame, outside its right edge, aligned with its top;
 *  4. beside the frame, outside its left edge;
 *  5. above the anchor.
 *
 * Every candidate is clamped into the window first and judged *after* the
 * clamp, so "beside the panel" with no room beside the panel is not mistaken
 * for a clear spot, and a candidate the clamp pushed over its own anchor is
 * rejected. The first candidate that crosses no obstacle wins. When none does,
 * the conventional dropdown (candidate 1) is returned with `overlaps: true`:
 * a menu that jumps somewhere surprising *and* still hides a webview is worse
 * than the expected spot with the webview hidden.
 */
export function placePopup(input: PlacementInput): Placement {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 6;
  const { anchor, size, viewport, frame } = input;
  const w = size.width;
  const h = size.height;
  const maxLeft = viewport.width - w - margin;
  const maxTop = viewport.height - h - margin;
  const anchorBottom = anchor.y + anchor.h;
  const anchorRight = anchor.x + anchor.w;

  const raw: { side: PopupSide; left: number; top: number }[] = [
    { side: 'below-end', left: anchorRight - w, top: anchorBottom + gap },
    { side: 'below-start', left: anchor.x, top: anchorBottom + gap },
  ];
  if (frame) {
    raw.push(
      { side: 'outside-right', left: frame.x + frame.w + gap, top: frame.y },
      { side: 'outside-left', left: frame.x - gap - w, top: frame.y },
    );
  }
  raw.push({ side: 'above-end', left: anchorRight - w, top: anchor.y - gap - h });

  let fallback: Placement | null = null;
  for (const c of raw) {
    const left = Math.round(clamp(c.left, margin, maxLeft));
    const top = Math.round(clamp(c.top, margin, maxTop));
    const box: Rect = { x: left, y: top, w, h };
    if (!fallback) fallback = { left, top, side: c.side, overlaps: true };
    if (intersects(box, anchor)) continue;
    if (!input.obstacles.some((o) => intersects(box, o))) {
      return { left, top, side: c.side, overlaps: false };
    }
  }
  // `raw` is never empty, so the first candidate always set `fallback`.
  const first = fallback as Placement;
  return { ...first, overlaps: input.obstacles.some((o) => intersects({ x: first.left, y: first.top, w, h }, o)) };
}

/* ── Live overlapping panels: native order and masks (#166) ─────────────── */

/** One canvas panel as {@link computeLayers} sees it. */
export interface LayerPanel {
  /** The panel id, which is also its tab id for a browser panel. */
  id: string;
  /** Canvas stacking; higher is in front. */
  z: number;
  /** The whole panel (header, chrome and body) on screen. */
  rect: Rect;
  /** Where its native webview is shown, or `null` when it has none on screen. */
  surface: Rect | null;
}

/** The `browser_layer_sync` payload. */
export interface LayerSync {
  /** Panels with a webview on screen, back to front. */
  order: string[];
  /** For each of them, what Astral's HTML must show through (empty = no mask). */
  masks: Record<string, Rect[]>;
}

/** `a ∩ b` grown to whole pixels (so a hole never leaves a hairline of page), or `null`. */
export function clipRect(a: Rect, b: Rect): Rect | null {
  const x0 = Math.floor(Math.max(a.x, b.x));
  const y0 = Math.floor(Math.max(a.y, b.y));
  const x1 = Math.ceil(Math.min(a.x + a.w, b.x + b.w));
  const y1 = Math.ceil(Math.min(a.y + a.h, b.y + b.h));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Larger than any window; the strips of {@link outsideCanvas} are cut from it. */
const FAR = 1_000_000;

/**
 * The parts of `surface` that lie outside `canvas`, as up to four disjoint
 * rects (left, right, above, below). A webview kept at its full size over a
 * canvas that is narrower than the window would paint over the sidebars, the
 * top bar and the input bar; masking these parts hides it there.
 */
export function outsideCanvas(surface: Rect, canvas: Rect): Rect[] {
  const strips: Rect[] = [
    { x: -FAR, y: -FAR, w: canvas.x + FAR, h: 2 * FAR },
    { x: canvas.x + canvas.w, y: -FAR, w: FAR, h: 2 * FAR },
    { x: canvas.x, y: -FAR, w: canvas.w, h: canvas.y + FAR },
    { x: canvas.x, y: canvas.y + canvas.h, w: canvas.w, h: FAR },
  ];
  const out: Rect[] = [];
  for (const s of strips) {
    const c = clipRect(surface, s);
    if (c) out.push(c);
  }
  return out;
}

/** Holes per webview Rust accepts without degrading (`MAX_RECTS` in `commands/browser_layers.rs`). */
export const MAX_HOLES_PER_TAB = 64;

function boundingBox(rects: readonly Rect[]): Rect {
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w));
  const y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * At most `max` holes covering everything `holes` covers. Short lists are
 * returned as they are. Otherwise: holes inside another one go, then holes that
 * overlap or touch are merged into their bounding box, and if that is still too
 * many the last ones are replaced by their joint bounding box. A merged hole is
 * only ever larger, so no page pixel is left over Astral's own UI.
 */
export function capHoles(holes: readonly Rect[], max: number = MAX_HOLES_PER_TAB): Rect[] {
  if (holes.length <= max) return [...holes];
  let rects = holes.filter((h, i) => !holes.some((o, j) => j !== i && contains(o, h) && (!contains(h, o) || j < i)));
  for (let merged = rects.length > max; merged; ) {
    merged = false;
    outer: for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]!;
        const b = rects[j]!;
        if (a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h) {
          rects = rects.filter((_, k) => k !== i && k !== j);
          rects.push(boundingBox([a, b]));
          merged = true;
          break outer;
        }
      }
    }
    if (rects.length <= max) break;
  }
  if (rects.length <= max) return rects;
  return [...rects.slice(0, max - 1), boundingBox(rects.slice(max - 1))];
}

function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

/**
 * Native order and masks for the canvas's browser webviews.
 *
 * The order is the canvas's (ties keep the input order). A webview is masked
 * by every panel in front of it — the whole panel rect: its header and chrome
 * are HTML that must show, and the part over its own webview is covered by
 * that webview anyway, which is stacked above — and by every open popup that
 * crosses it. Holes are clipped to the webview.
 *
 * `overlays` is every other piece of Astral's HTML that sits above the canvas:
 * the open popups and the shell surfaces (chat sidebar, input bar, ...). When
 * `canvas` is given, whatever part of a webview lies outside it is masked too,
 * so a webview kept at its full size cannot paint over the window's own chrome
 * even where no overlay is registered.
 */
export function computeLayers(panels: readonly LayerPanel[], overlays: readonly Rect[], canvas: Rect | null = null): LayerSync {
  const sorted = panels.map((p, i) => ({ p, i })).sort((a, b) => a.p.z - b.p.z || a.i - b.i).map((e) => e.p);
  const order: string[] = [];
  const masks: Record<string, Rect[]> = {};
  sorted.forEach((p, i) => {
    const surface = p.surface;
    if (!surface || surface.w <= 0 || surface.h <= 0) return;
    order.push(p.id);
    const holes: Rect[] = [];
    for (const front of sorted.slice(i + 1)) {
      const c = clipRect(front.rect, surface);
      if (c) holes.push(c);
    }
    const outside = canvas ? outsideCanvas(surface, canvas) : [];
    holes.push(...outside);
    for (const ov of overlays) {
      const c = clipRect(ov, surface);
      if (c && !outside.some((o) => contains(o, c))) holes.push(c);
    }
    masks[p.id] = capHoles(holes);
  });
  return { order, masks };
}
