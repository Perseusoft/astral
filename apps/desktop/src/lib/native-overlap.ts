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
