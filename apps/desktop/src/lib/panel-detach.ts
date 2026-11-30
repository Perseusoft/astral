/**
 * Drag-out gesture (#165): dragging a browser panel's header past the edge of
 * Astral's window and releasing there moves the panel into a window of its own.
 *
 * Pure on purpose: the header's drag handler feeds it the release point and
 * the distance travelled, so the rule is testable without a window. Two guards
 * keep it from firing by accident: the pointer must have travelled a real
 * distance (a click or a nudge is not a gesture), and it must be released
 * clearly outside the viewport, not on its last pixel.
 */

export interface DetachRelease {
  /** Pointer position at release, client coordinates (may be outside the viewport). */
  x: number;
  y: number;
  /** The window's inner size. */
  viewport: { width: number; height: number };
  /** Distance from where the drag began to the release point. */
  travelled: number;
}

/** The pointer must be this far (px) beyond an edge when released. */
export const DETACH_OUTSIDE_MARGIN_PX = 12;
/** The drag must have moved at least this far (px). */
export const DETACH_MIN_TRAVEL_PX = 48;

/**
 * Whether releasing here detaches the panel. A pointer that never left (or
 * left a pixel) and a drag that barely moved both answer false.
 */
export function releasedOutside(
  r: DetachRelease,
  margin = DETACH_OUTSIDE_MARGIN_PX,
  minTravel = DETACH_MIN_TRAVEL_PX,
): boolean {
  if (![r.x, r.y, r.viewport.width, r.viewport.height, r.travelled].every(Number.isFinite)) return false;
  if (r.travelled < minTravel) return false;
  return r.x < -margin || r.y < -margin || r.x > r.viewport.width + margin || r.y > r.viewport.height + margin;
}
