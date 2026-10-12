/**
 * Where the Mini TV is, as arithmetic.
 *
 * `panel-layout.ts` exists because a layout decision dressed up as a search
 * produced a demo with two panels on top of each other, and the defect was
 * three pixels in a loop bound plus a canvas height smaller than the height
 * panels asked for. This file is the Mini TV's half of the same discipline, and
 * it is held to the same two rules:
 *
 *   1. **Every number is an argument.** No `window.innerHeight` in here, no DOM
 *      at all, so the awkward cases are assertable: a 1546×836 window, a
 *      900px laptop, a canvas genuinely shorter than the frame.
 *   2. **Nothing redeclares a constant `panel-layout.ts` owns.** `EDGE`, `GAP`
 *      and `MINIMIZED_HEIGHT` are imported. The iOS app and the Rust mobile
 *      core assert against those exact values to detect drift, and a second
 *      source of truth for "how far from the edge does a floating thing sit" is
 *      how the two halves of the product come apart.
 *
 * ## The clamp, and the mistake it is written to avoid
 *
 * The one failure that matters here is the one `panel-layout.ts`'s module doc
 * names: a bound computed from a size nobody checked against the space
 * available. For a frame it takes this form — clamp the *position* before the
 * *size* and you get a frame hanging off the canvas by however much too big it
 * was. Worked through, on a short window:
 *
 *     canvas 960×300   →  region = {x:10, y:10, w:940, h:280}
 *     frame  720×405   (the large preset, restored from a wider session)
 *
 *     position-first:  maxY = 10 + 280 − 405 = −115  →  y = −115
 *                      The frame's top edge — which is where the close button
 *                      is — sits 115px above the canvas. The canvas starts
 *                      ~80px down the window, so the close button is 35px off
 *                      the top of the screen. The Mini TV is now unclosable,
 *                      which breaks the one promise it makes.
 *
 *     size-first:      height = min(405, 280) = 280 → maxY = 10 + 280 − 280 = 10
 *                      → y = 10. Flush, visible, closable.
 *
 * So `clampToCanvas` clamps the size first, always, and the position against
 * the already-clamped size. Note what that means and that it is deliberate: on
 * a canvas smaller than `MINITV_MIN_WIDTH` the frame goes *below* its own
 * minimum rather than off the edge. `panel-layout.ts`'s `fitCell` made the same
 * call for the same reason — "a panel wider than the canvas is worse than a
 * cramped one, since its resize grip and the right half of its header would be
 * off screen" — and for the Mini TV the thing that would be off screen is the
 * close button.
 *
 * ## Why the frame is aspect-locked
 *
 * 16:9, always, including under free resize. A frame whose box does not match
 * its video letterboxes, and a letterboxed PiP window is mostly black
 * rectangle — at the smallest preset it would be more black than video. Locking
 * the aspect makes free resize effectively one-dimensional, which is also why
 * the resize handles are the four corners and not the four edges: a corner is
 * the handle whose gesture already means "both axes at once".
 */

import { usableRegion, type Rect, type Size } from './panel-layout';
import { MINITV_CONTROL_BAR_HEIGHT, type MiniTvPresentation } from './minitv-player-contract';

/* ── The four corners ────────────────────────────────────────────────────── */

/**
 * Where the frame snaps to.
 *
 * Corners of the **canvas**, not of the window. The canvas is the region panels
 * live in — between the top bar and the input bar, between whichever sidebars
 * are open — and snapping to the window's corners instead would park the frame
 * under the input bar at the bottom and under the top bar at the top. `null`
 * elsewhere in this module means "free-floating", which is a state the user can
 * be in on purpose and is not a failed snap.
 */
export type MiniTvCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export const MINITV_CORNERS: readonly MiniTvCorner[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];

/* ── Sizes ───────────────────────────────────────────────────────────────── */

export type MiniTvPreset = 'small' | 'medium' | 'large';

/** Width drives height; `9/16` of the width is the height, everywhere. */
export const MINITV_ASPECT = 16 / 9;

/**
 * The three presets, as widths.
 *
 *  • **320** — the thumbnail. This is the PiP substitute: what the user gets
 *    when native Picture-in-Picture is unavailable or silently declines, and
 *    what they pick when they want the video out of the way but still inside
 *    Astral. The arithmetic that says 320 is genuinely usable rather than a
 *    shrunken panel with clipped controls is under `MINITV_MIN_WIDTH`.
 *  • **480** — the default, and the first width at which the player's full
 *    control set fits (see `MINITV_FULL_CHROME_MIN_WIDTH`, 468). It clears that
 *    threshold by 12px, which is thin; if the player finds the seek bar too
 *    short at this width, the honest fix is to raise the threshold so 480 falls
 *    back to `compact`, not to widen the preset.
 *  • **720** — "I am actually watching this". 720×405 is a quarter of a 1440p
 *    screen and still leaves a readable canvas beside it on a 1546px window:
 *    1226 canvas − 720 frame = 506, above `MIN_COLUMN_WIDTH`'s 360.
 */
export const MINITV_PRESET_WIDTHS: Readonly<Record<MiniTvPreset, number>> = {
  small: 320,
  medium: 480,
  large: 720,
};

export const MINITV_DEFAULT_PRESET: MiniTvPreset = 'medium';

/**
 * The narrowest the frame may be dragged, and the arithmetic behind it.
 *
 * Two chrome strips sit over the video, each `MINIMIZED_HEIGHT` (36) tall: the
 * window's own — drag affordance, size cycle, fullscreen, close — at the top,
 * and the player's control bar at the bottom. Both auto-hide, so they are over
 * the video rather than beside it; the frame's height is the video's height.
 *
 * The floor is set by requiring that **at least half the frame is uncovered
 * even with both strips showing**, because the moment the user is reaching for
 * the controls is the moment they are least able to afford losing the picture:
 *
 *     band(h) = h − 2 × 36 = h − 72
 *     band(h) ≥ h / 2   ⇔   h/2 ≥ 72   ⇔   h ≥ 144
 *     h = w / (16/9)    ⇒   w ≥ 144 × 16/9 = 256
 *
 * Checked against the other constraint, the player's compact bar, which needs
 * play (28) + a seek bar that can actually be dragged (120) + mute (28) +
 * 2 gaps (12) + padding (12) = 200. 256 clears it with 56px to spare, so the
 * video band is the binding constraint and the control bar is not — which is
 * the right way round, since a clipped control bar is invisible until pressed.
 *
 * And at the small preset, the one that stands in for native PiP:
 *
 *     320×180  →  band = 180 − 72 = 108  (60% of the frame)
 *                 compact bar = 200 of 320, leaving 120 for the seek bar
 *
 * Both fit with room, which is the claim "the smallest preset is genuinely
 * usable" needed to be able to make.
 */
export const MINITV_MIN_WIDTH = 256;
export const MINITV_MIN_HEIGHT = Math.round(MINITV_MIN_WIDTH / MINITV_ASPECT); // 144

/**
 * The width at which the player's full control set fits, itemised so the number
 * can be argued with rather than just believed:
 *
 *     play/pause                 28
 *     time readout "12:34/45:67" 96
 *     volume button + slider     84
 *     speed                      32
 *     quality                    32
 *     subtitles                  28
 *     six gaps at 6              36
 *     padding, both ends         12
 *     ────────────────────────── 348 of furniture
 *     a seek bar worth having   120
 *     ────────────────────────── 468
 *
 * Below this the window asks the player for `compact` and the player drops or
 * folds away everything past play / seek / mute. The window computes it rather
 * than the player measuring itself, because the window is what changes the
 * width: a self-measuring player would paint the full set for one frame on
 * every tick of the resize grip.
 */
export const MINITV_FULL_CHROME_MIN_WIDTH = 468;

/** The window's own chrome strip — same height as the player's, same reason. */
export const MINITV_CHROME_HEIGHT = MINITV_CONTROL_BAR_HEIGHT;

/**
 * How near a corner counts as "put it in that corner".
 *
 * Measured frame-corner to canvas-corner, not pointer to edge, and that is why
 * it is not `panel-arrangement.ts`'s `SNAP_EDGE` (24). That number is a
 * *pointer* hit zone for a different gesture: a panel is snapped by driving the
 * cursor into the canvas edge. The Mini TV is a small box the user throws at a
 * corner, so what is being aimed is the box, and the tolerance has to be in
 * proportion to it. 72 is 22% of the small preset's width — close enough that
 * a release at that distance visibly *was* a corner attempt, far enough that a
 * frame deliberately parked a little inboard stays where it was put.
 */
export const MINITV_SNAP_RADIUS = 72;

/**
 * How far the pointer must travel before a press becomes a drag.
 *
 * The frame can be picked up anywhere, including over the video itself, which
 * in most players is also the play/pause target. A threshold is what lets both
 * gestures live on the same pixels: under 4px the press was a click and is left
 * entirely alone, over it the window starts moving and the click never happens.
 * Four, not one, because a trackpad reports sub-pixel jitter on a deliberate
 * tap, and not ten, because a 10px dead zone makes the window feel stuck.
 */
export const MINITV_DRAG_THRESHOLD = 4;

/* ── Fitting ─────────────────────────────────────────────────────────────── */

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * The widest a 16:9 frame can be and still fit the canvas in both axes.
 *
 * The height term is the one that is easy to forget: a 940px-wide region 280px
 * tall cannot hold a 940px frame, because 940/(16/9) is 529. Floored at
 * `MINITV_MIN_WIDTH` so callers always get a usable number to clamp against;
 * `clampToCanvas` is what then concedes the minimum on a canvas smaller
 * than it.
 */
export function maxFrameWidth(canvas: Size): number {
  const region = usableRegion(canvas);
  return Math.max(
    MINITV_MIN_WIDTH,
    Math.min(region.width, Math.floor(region.height * MINITV_ASPECT)),
  );
}

/** A width, clamped and given its 16:9 height. */
export function fitFrame(width: number, canvas: Size): Size {
  const w = Math.round(clampNumber(width, MINITV_MIN_WIDTH, maxFrameWidth(canvas)));
  return { width: w, height: Math.round(w / MINITV_ASPECT) };
}

/** A preset, as a size that fits this canvas. */
export function presetSize(preset: MiniTvPreset, canvas: Size): Size {
  return fitFrame(MINITV_PRESET_WIDTHS[preset], canvas);
}

/**
 * The frame, forced inside the canvas.
 *
 * Size first, then position against the clamped size. See the module doc for
 * the worked arithmetic of what clamping them the other way round produces.
 */
export function clampToCanvas(rect: Rect, canvas: Size): Rect {
  const region = usableRegion(canvas);

  const width = Math.min(rect.width, region.width);
  const height = Math.min(rect.height, region.height);

  // Both are >= region.x / region.y by construction, since width <= region.width
  // and height <= region.height. Written as the subtraction rather than guarded
  // with a `Math.max`, so that if someone later reorders the two clamps the
  // result goes visibly wrong here instead of being quietly papered over.
  const maxX = region.x + region.width - width;
  const maxY = region.y + region.height - height;

  return {
    x: Math.round(clampNumber(rect.x, region.x, maxX)),
    y: Math.round(clampNumber(rect.y, region.y, maxY)),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/* ── Corners ─────────────────────────────────────────────────────────────── */

/**
 * The frame parked in one corner of the canvas.
 *
 * Inset by `EDGE` — the same inset every panel gets from `usableRegion` — so a
 * cornered Mini TV lines up with a panel snapped to the same corner instead of
 * sitting a few pixels off it.
 */
export function cornerRect(corner: MiniTvCorner, size: Size, canvas: Size): Rect {
  const region = usableRegion(canvas);
  const fitted = fitFrame(size.width, canvas);
  const right = corner === 'top-right' || corner === 'bottom-right';
  const bottom = corner === 'bottom-left' || corner === 'bottom-right';
  return clampToCanvas(
    {
      x: right ? region.x + region.width - fitted.width : region.x,
      y: bottom ? region.y + region.height - fitted.height : region.y,
      width: fitted.width,
      height: fitted.height,
    },
    canvas,
  );
}

/**
 * Which corner a released frame was being thrown at, or `null`.
 *
 * Each of the frame's four corners is compared to the canvas corner it would
 * land in, by Chebyshev distance (the larger of |dx| and |dy|) rather than
 * Euclidean. A square tolerance is what the gesture feels like: the user who
 * has got the frame flush against the right edge and 60px up from the bottom
 * means the bottom-right corner, and a radial measure would call that 60px away
 * on the diagonal and refuse.
 */
export function nearestCorner(
  rect: Rect,
  canvas: Size,
  radius = MINITV_SNAP_RADIUS,
): MiniTvCorner | null {
  let best: MiniTvCorner | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const corner of MINITV_CORNERS) {
    const target = cornerRect(corner, rect, canvas);
    const distance = Math.max(Math.abs(rect.x - target.x), Math.abs(rect.y - target.y));
    if (distance <= radius && distance < bestDistance) {
      best = corner;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Where a released frame ends up, and whether it is cornered.
 *
 * One function so the two answers cannot disagree: the rect returned is the
 * corner's rect when a corner was hit and the free position otherwise, and the
 * corner returned is what gets persisted so the next launch reproduces it even
 * on a differently sized canvas. That last part is the reason a corner is
 * remembered at all rather than just x/y — x/y from a 2560px screen is halfway
 * off a 1440px one, while "bottom right" survives the move.
 */
export function settle(
  rect: Rect,
  canvas: Size,
  radius = MINITV_SNAP_RADIUS,
): { rect: Rect; corner: MiniTvCorner | null } {
  const corner = nearestCorner(rect, canvas, radius);
  return corner
    ? { rect: cornerRect(corner, rect, canvas), corner }
    : { rect: clampToCanvas(rect, canvas), corner: null };
}

/* ── Resizing ────────────────────────────────────────────────────────────── */

/** Resize grips are the four corners; see the module doc on the aspect lock. */
export type MiniTvHandle = MiniTvCorner;

/**
 * The frame after dragging a corner grip by (dx, dy) from where it started.
 *
 * `start` is the rect at `pointerdown`, not the live rect, so the result is a
 * pure function of the total pointer displacement. Accumulating deltas frame by
 * frame instead would compound every clamp: drag past the minimum, come back,
 * and the frame would be left smaller than it was when you started.
 *
 * The anchor is the corner opposite the grip — grab the top-left and the
 * bottom-right stays put — which is what makes a resize feel like reshaping the
 * frame rather than moving it. `dy` is deliberately unused: the aspect is
 * locked, so width is the only input, and the vertical component of the gesture
 * is already implied by it.
 */
export function resizeFrom(
  handle: MiniTvHandle,
  start: Rect,
  dx: number,
  canvas: Size,
): Rect {
  const grabsLeft = handle === 'top-left' || handle === 'bottom-left';
  const grabsTop = handle === 'top-left' || handle === 'top-right';

  const size = fitFrame(grabsLeft ? start.width - dx : start.width + dx, canvas);

  return clampToCanvas(
    {
      x: grabsLeft ? start.x + start.width - size.width : start.x,
      y: grabsTop ? start.y + start.height - size.height : start.y,
      width: size.width,
      height: size.height,
    },
    canvas,
  );
}

/* ── What the player is told ─────────────────────────────────────────────── */

/**
 * How much chrome the player should draw at this width.
 *
 * All three of the player's own values are used, and the third is the
 * interesting one:
 *
 *  • `full` at `MINITV_FULL_CHROME_MIN_WIDTH` and above — the itemised width at
 *    which the whole control set fits.
 *  • `compact` below it — the player collapses its menus behind one settings
 *    button and shrinks its hit targets to 26px.
 *  • `bare` below `MINITV_MIN_WIDTH`, which is only reachable when the *canvas*
 *    has squeezed the frame under its own floor (see `clampToCanvas`). At that
 *    width even the compact bar would be clipped, and a clipped control bar is
 *    invisible until pressed. Drawing no controls and saying so is the honest
 *    answer; the window's own close button is unaffected, so the user is not
 *    trapped by it.
 *
 * The window decides this rather than the player measuring itself, because the
 * window is what changes the width: a self-measuring player would paint the
 * full set for one frame on every tick of the resize grip.
 */
export function presentationFor(width: number): MiniTvPresentation {
  if (width < MINITV_MIN_WIDTH) return 'bare';
  return width >= MINITV_FULL_CHROME_MIN_WIDTH ? 'full' : 'compact';
}

/**
 * How much of the frame is still video with both chrome strips showing.
 *
 * Exported because it is the claim `MINITV_MIN_WIDTH` is built on, and a claim
 * in a comment is a claim nothing checks. Clamped at zero: a frame the canvas
 * has squeezed below the minimum has no band at all, and a negative one would
 * read as a measurement rather than as the concession it is.
 */
export function videoBandHeight(size: Size): number {
  return Math.max(0, size.height - 2 * MINITV_CHROME_HEIGHT);
}

/**
 * Whether this size is big enough to be the thing it claims to be: a window
 * with visible video and reachable controls at the same time.
 *
 * False only when the canvas has forced the frame below its own minimum, which
 * is exactly when the window should say so rather than draw a chrome sandwich
 * with nothing in the middle.
 */
export function isUsableFrame(size: Size): boolean {
  return size.width >= MINITV_MIN_WIDTH && videoBandHeight(size) >= size.height / 2;
}

/* ── Restoring ───────────────────────────────────────────────────────────── */

/** The frame's geometry as it is persisted — plain JSON, see the contract. */
export interface MiniTvGeometry extends Rect {
  /** The corner it is parked in, or `null` for free-floating. */
  corner: MiniTvCorner | null;
  /** The preset it was last set to, or `null` after a free resize. */
  preset: MiniTvPreset | null;
}

export function defaultGeometry(canvas: Size): MiniTvGeometry {
  // Bottom right, because that is where a picture-in-picture window lives in
  // every product that has one, and because the canvas's top-left is where
  // `placeOne` puts the first panel of an answer — the two should not fight.
  const size = presetSize(MINITV_DEFAULT_PRESET, canvas);
  return {
    ...cornerRect('bottom-right', size, canvas),
    corner: 'bottom-right',
    preset: MINITV_DEFAULT_PRESET,
  };
}

function isPreset(value: unknown): value is MiniTvPreset {
  return value === 'small' || value === 'medium' || value === 'large';
}

function isCorner(value: unknown): value is MiniTvCorner {
  return MINITV_CORNERS.includes(value as MiniTvCorner);
}

/**
 * Narrow whatever came out of `localStorage` into a geometry, against a canvas.
 *
 * Every field is re-derived rather than trusted, because the thing on the other
 * side of a `JSON.parse` is a string somebody could have hand-edited, written
 * by a build that no longer exists, or recorded on a 2560×1440 screen the user
 * has since unplugged. The last of those is the common one and is why a
 * remembered **corner wins over remembered x/y**: the corner reproduces the
 * user's intent on the new canvas, while the coordinates reproduce a position
 * that is now off the edge of it.
 */
export function restoreGeometry(raw: unknown, canvas: Size): MiniTvGeometry {
  if (!raw || typeof raw !== 'object') return defaultGeometry(canvas);
  const r = raw as Record<string, unknown>;

  const preset = isPreset(r.preset) ? r.preset : null;
  const corner = isCorner(r.corner) ? r.corner : null;

  const width = typeof r.width === 'number' && Number.isFinite(r.width)
    ? r.width
    : preset
      ? MINITV_PRESET_WIDTHS[preset]
      : MINITV_PRESET_WIDTHS[MINITV_DEFAULT_PRESET];
  const size = fitFrame(width, canvas);

  if (corner) return { ...cornerRect(corner, size, canvas), corner, preset };

  const x = typeof r.x === 'number' && Number.isFinite(r.x) ? r.x : 0;
  const y = typeof r.y === 'number' && Number.isFinite(r.y) ? r.y : 0;
  return { ...clampToCanvas({ x, y, ...size }, canvas), corner: null, preset };
}
