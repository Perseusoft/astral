/**
 * Where a tour bubble goes, given where its target actually is.
 *
 * Nothing here stores a coordinate. Every number is derived from a live
 * `getBoundingClientRect()` at the moment the step is shown, which is the whole
 * reason this is a function and not a table of positions: this shell's controls
 * have moved between surfaces repeatedly, and a tour pinned to pixels points at
 * empty space the first time a button changes row — silently, because nothing
 * about a hardcoded `top: 48px` can fail a test.
 *
 * Pure, and deliberately DOM-free so the awkward cases can be asserted: a target
 * at the very bottom of a 320×568 viewport, a bubble taller than the space above
 * and below it, a target that has scrolled off screen entirely.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export type BubbleSide = 'above' | 'below' | 'right' | 'left' | 'over';

export interface Placement {
  x: number;
  y: number;
  /** Which side of the target the bubble ended up on. `over` means it had to overlap. */
  side: BubbleSide;
}

/**
 * Is this target worth pointing at?
 *
 * A zero-sized box is a control that is not rendered — `display: none`, a
 * `<Show>` that is false, a collapsed sidebar. A box entirely outside the
 * viewport is a control that is rendered somewhere nobody can see, which for the
 * purposes of a tour is the same thing: a step whose target is off screen must be
 * skipped, not pointed at.
 */
export function isTargetUsable(rect: Rect | null | undefined, viewport: Size): boolean {
  if (!rect) return false;
  if (rect.width <= 0 || rect.height <= 0) return false;
  const offRight = rect.x >= viewport.width;
  const offLeft = rect.x + rect.width <= 0;
  const offBottom = rect.y >= viewport.height;
  const offTop = rect.y + rect.height <= 0;
  return !(offRight || offLeft || offBottom || offTop);
}

/**
 * Place the bubble near the target without covering it, if that is possible.
 *
 * Below first, then above — the same preference as the tooltip layer, for the
 * same reason: reading order. Then beside it, which is the case a tooltip never
 * has to handle and a tour always does: the target is often a whole panel, 570px
 * tall in an 800px window, and there is no band above or below it worth using
 * while there are 500 clear pixels to its right. Covering the thing you are
 * describing is the one outcome worth working to avoid.
 *
 * When nothing fits — 320×568, a tall target in the middle — the bubble is
 * clamped into the viewport and reported as `side: 'over'` rather than hidden. A
 * bubble pushed off the bottom edge is worse than one that overlaps, and the ring
 * still says where to look.
 *
 * With no target at all the bubble is centred: that is the form the tour takes
 * when a step is about the app as a whole rather than one control.
 */
export function placeTourBubble(
  target: Rect | null,
  bubble: Size,
  viewport: Size,
  gap = 12,
  margin = 12,
): Placement {
  const clampX = (value: number): number => {
    const max = viewport.width - margin - bubble.width;
    // A bubble wider than the viewport cannot be clamped into it; pin it to the
    // left gutter so the start of the sentence is readable.
    if (max <= margin) return Math.min(margin, Math.max(0, viewport.width - bubble.width));
    return Math.min(Math.max(value, margin), max);
  };

  if (!target) {
    return {
      x: clampX(Math.round(viewport.width / 2 - bubble.width / 2)),
      y: Math.max(margin, Math.round(viewport.height / 2 - bubble.height / 2)),
      side: 'over',
    };
  }

  const x = clampX(Math.round(target.x + target.width / 2 - bubble.width / 2));

  const below = target.y + target.height + gap;
  const above = target.y - gap - bubble.height;
  const fitsBelow = below + bubble.height <= viewport.height - margin;
  const fitsAbove = above >= margin;

  if (fitsBelow) return { x, y: below, side: 'below' };
  if (fitsAbove) return { x, y: above, side: 'above' };

  // Beside it. Vertically, line the bubble's top up with the target's and clamp,
  // so a tall target gets a bubble next to its head rather than its middle.
  const sideY = Math.min(
    Math.max(target.y, margin),
    Math.max(margin, viewport.height - margin - bubble.height),
  );
  const rightX = target.x + target.width + gap;
  if (rightX + bubble.width <= viewport.width - margin) {
    return { x: rightX, y: sideY, side: 'right' };
  }
  const leftX = target.x - gap - bubble.width;
  if (leftX >= margin) {
    return { x: leftX, y: sideY, side: 'left' };
  }

  // Nothing fits. Use the band with more room and clamp hard.
  const roomBelow = viewport.height - (target.y + target.height);
  const roomAbove = target.y;
  const maxY = Math.max(margin, viewport.height - margin - bubble.height);
  const y = roomBelow >= roomAbove ? Math.min(below, maxY) : Math.max(margin, Math.min(above, maxY));
  return { x, y, side: 'over' };
}

/**
 * The four rectangles that dim everything except the target.
 *
 * A cut-out rather than a ring so the control keeps its own colours — a tour that
 * tints the thing it is describing is a tour that describes something the user
 * will never see again. Returned as plain boxes so the component renders four
 * divs and no `clip-path`: WebKit on Linux has historically disagreed about
 * `clip-path` on a fixed element, and four rectangles cannot disagree with
 * anybody.
 */
export function veilBoxes(target: Rect | null, viewport: Size, pad = 6): Rect[] {
  if (!target) {
    return [{ x: 0, y: 0, width: viewport.width, height: viewport.height }];
  }
  const left = Math.max(0, target.x - pad);
  const top = Math.max(0, target.y - pad);
  const right = Math.min(viewport.width, target.x + target.width + pad);
  const bottom = Math.min(viewport.height, target.y + target.height + pad);

  return [
    { x: 0, y: 0, width: viewport.width, height: top },
    { x: 0, y: bottom, width: viewport.width, height: Math.max(0, viewport.height - bottom) },
    { x: 0, y: top, width: left, height: Math.max(0, bottom - top) },
    {
      x: right,
      y: top,
      width: Math.max(0, viewport.width - right),
      height: Math.max(0, bottom - top),
    },
  ].filter((box) => box.width > 0 && box.height > 0);
}
