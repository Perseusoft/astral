/**
 * The arrangement the user picks, in the same arithmetic as the one Astral infers.
 *
 * `panel-layout.ts` answers "a turn is delivering N panels — where do they go?".
 * This file answers the manual counterpart: "the user says *this* is how the
 * canvas should be divided — what are the rectangles?". They are deliberately
 * the same kind of object. A cell from `planArrival` and a cell from
 * `planArrangement` are both a `Rect` in canvas coordinates, obey the same
 * `GAP`, the same `EDGE`, and the same two readability floors
 * (`MIN_COLUMN_WIDTH`, `MIN_ROW_HEIGHT`). Nothing here redefines a constant;
 * every one of them is imported, because the mobile apps assert against those
 * exact values and a second source of truth for "how wide is a readable column"
 * is how the two halves of the product drift apart.
 *
 * ## The primitive is a fraction, not a name
 *
 * macOS's green-button menu is a list of names — left half, right half,
 * quadrants. Names do not compose and do not survive a new window size. The
 * primitive here is a `Fraction`: a sub-rectangle of the region expressed in
 * units of the region. "Left half" is `{fx: 0, fy: 0, fw: 0.5, fh: 1}`, and
 * every named target in the UI is a preset over that one type. Consequences:
 *
 *   • A snap target and an arrangement slot are the same type, so dragging a
 *     panel to the left edge and picking "Two-up" land in the same coordinate
 *     system and leave no seam between them.
 *   • A new arrangement is a new entry in an array, not a new branch.
 *   • A touch surface renders the same array; see `snapTargetAt`, which takes a
 *     point and a hit-zone size rather than a MouseEvent, so `touchmove` and
 *     `pointermove` drive it unchanged.
 *
 * ## Gaps are part of the fraction, not an afterthought
 *
 * `slotRect` maps a fraction into the region by working in "slot units" of
 * `width + GAP` and then subtracting one GAP from the result. Two halves of a
 * 1226px region come out 605 + 16 + 605 = 1226 exactly; three thirds come out
 * 398 + 16 + 398 + 16 + 398 = 1226 exactly. No rounding slack accumulates at
 * the right edge, which is the class of bug (three pixels in a loop bound) that
 * `panel-layout.ts` exists to have fixed once.
 *
 * ## How this reaches touch, where there is no hover and no green button
 *
 * The mobile apps are scaffolded on other branches and nothing here builds their
 * UI. But a model that only works with a pointer is the wrong model, so this is
 * what the three desktop gestures become, and what in this file makes each of
 * them possible:
 *
 *   • **The menu** becomes a long-press on the panel header opening a sheet. It
 *     is already a data-driven list — `MOVE_RESIZE_TARGETS` and
 *     `availableArrangements(canvas)` — so a touch surface renders the same two
 *     arrays and calls the same `planArrangement`. Nothing about the menu lives
 *     in the desktop component except how it is drawn.
 *   • **Drag-to-edge with a preview** becomes the identical gesture under a
 *     finger. `snapTargetAt` takes a *point*, not a MouseEvent, so `touchmove`
 *     and `pointermove` drive it unchanged — and the hit zone is a parameter,
 *     because 24px is a mouse number and a fingertip needs `TOUCH_SNAP_EDGE`.
 *   • **Hover previews** have no touch equivalent and are not used: the preview
 *     appears during a drag, which exists on both, rather than on hover, which
 *     does not.
 *
 * The one thing touch will have to decide for itself is Alt-to-suppress, since
 * there is no modifier to hold. `SnapOptions.enabled` simply stays true there,
 * which is why it is an option and not a hardcoded modifier check.
 *
 * ## Floors are enforced by refusing, not by shrinking
 *
 * An arrangement whose cells fall below `MIN_COLUMN_WIDTH` or `MIN_ROW_HEIGHT`
 * is reported `feasible: false` and the UI disables it. It is never silently
 * substituted for a smaller one: a menu item that quietly does something other
 * than its label is worse than a menu item that is greyed out with a reason.
 * The same rule governs snapping — `snapRect` returns `null` for a target that
 * would produce an unreadable panel, and a drag over that zone simply shows no
 * preview and drops where the pointer is.
 */

import {
  GAP,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  occupiedBoxes,
  overlaps,
  usableRegion,
  type ExistingPanel,
  type Rect,
  type Size,
} from './panel-layout';

/**
 * A sub-rectangle of a region, in units of the region.
 *
 * All four numbers are in `[0, 1]`, and `fx + fw` / `fy + fh` are expected to be
 * `<= 1`. Nothing clamps them, because every value in this file is a literal in
 * the tables below — a fraction that escapes the unit square is a typo, and a
 * test asserts the tables are well formed rather than code silently repairing
 * them at runtime.
 */
export interface Fraction {
  fx: number;
  fy: number;
  fw: number;
  fh: number;
}

/* ── Named targets ───────────────────────────────────────────────────────── */

/**
 * What a single panel can be snapped or sent to.
 *
 * The four halves and four quadrants are macOS's "Move & Resize" list. `fill`
 * is its "Fill". The thirds are not in that menu but are in every window
 * manager people reach for after it, and they cost one table row each because
 * the primitive is a fraction.
 */
export type SnapTarget =
  | 'fill'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'left-third'
  | 'centre-third'
  | 'right-third';

export const SNAP_FRACTIONS: Readonly<Record<SnapTarget, Fraction>> = {
  fill: { fx: 0, fy: 0, fw: 1, fh: 1 },
  left: { fx: 0, fy: 0, fw: 1 / 2, fh: 1 },
  right: { fx: 1 / 2, fy: 0, fw: 1 / 2, fh: 1 },
  top: { fx: 0, fy: 0, fw: 1, fh: 1 / 2 },
  bottom: { fx: 0, fy: 1 / 2, fw: 1, fh: 1 / 2 },
  'top-left': { fx: 0, fy: 0, fw: 1 / 2, fh: 1 / 2 },
  'top-right': { fx: 1 / 2, fy: 0, fw: 1 / 2, fh: 1 / 2 },
  'bottom-left': { fx: 0, fy: 1 / 2, fw: 1 / 2, fh: 1 / 2 },
  'bottom-right': { fx: 1 / 2, fy: 1 / 2, fw: 1 / 2, fh: 1 / 2 },
  'left-third': { fx: 0, fy: 0, fw: 1 / 3, fh: 1 },
  'centre-third': { fx: 1 / 3, fy: 0, fw: 1 / 3, fh: 1 },
  'right-third': { fx: 2 / 3, fy: 0, fw: 1 / 3, fh: 1 },
};

/** The order the panel menu lists single-panel targets in. */
export const MOVE_RESIZE_TARGETS: readonly SnapTarget[] = [
  'left',
  'right',
  'top',
  'bottom',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'fill',
];

/* ── Whole-canvas arrangements ───────────────────────────────────────────── */

/**
 * A division of the whole canvas, as an ordered list of slots.
 *
 * macOS's "Fill & Arrange" asks you to click the other window. Astral has no
 * such picker and does not need one: panels already have a z-order, so the
 * panel the menu was opened from takes slot 0 and the next frontmost visible
 * panels take the rest (see `assignArrangement`). Panels past the last slot are
 * left exactly where they are — an arrangement is a statement about the panels
 * it names, not a licence to move everything on the canvas.
 */
export type ArrangementId =
  | 'fill'
  | 'two-up'
  | 'stacked-two'
  | 'three-up'
  | 'focus-left'
  | 'quadrants';

export interface Arrangement {
  id: ArrangementId;
  /** One per panel this arrangement places, in assignment order. */
  slots: readonly Fraction[];
}

export const ARRANGEMENTS: readonly Arrangement[] = [
  { id: 'fill', slots: [SNAP_FRACTIONS.fill] },
  { id: 'two-up', slots: [SNAP_FRACTIONS.left, SNAP_FRACTIONS.right] },
  { id: 'stacked-two', slots: [SNAP_FRACTIONS.top, SNAP_FRACTIONS.bottom] },
  {
    id: 'three-up',
    slots: [SNAP_FRACTIONS['left-third'], SNAP_FRACTIONS['centre-third'], SNAP_FRACTIONS['right-third']],
  },
  {
    // One wide panel and two stacked beside it — the shape a comparison takes
    // when one of the three answers is the one being read and the other two are
    // being referred to.
    id: 'focus-left',
    slots: [SNAP_FRACTIONS.left, SNAP_FRACTIONS['top-right'], SNAP_FRACTIONS['bottom-right']],
  },
  {
    id: 'quadrants',
    slots: [
      SNAP_FRACTIONS['top-left'],
      SNAP_FRACTIONS['top-right'],
      SNAP_FRACTIONS['bottom-left'],
      SNAP_FRACTIONS['bottom-right'],
    ],
  },
];

export function arrangementById(id: ArrangementId): Arrangement {
  const found = ARRANGEMENTS.find((a) => a.id === id);
  // Unreachable while `ArrangementId` and `ARRANGEMENTS` agree, which a test
  // asserts; spelled out so the return type is not a lie.
  if (!found) throw new Error(`unknown arrangement: ${id}`);
  return found;
}

/* ── Fraction → rectangle ────────────────────────────────────────────────── */

/**
 * Place a fraction inside a region, with `GAP` between neighbouring slots.
 *
 * The arithmetic works in slot units of `size + GAP` and subtracts one GAP at
 * the end, so adjacent slots are exactly `GAP` apart and the last one ends
 * exactly on the region's far edge. Rounding happens on the offsets (which are
 * shared between neighbours) rather than on the sizes, so the two halves of a
 * region whose width is odd differ by at most one pixel and still sum, with the
 * gap, to the region.
 */
export function slotRect(fraction: Fraction, region: Rect): Rect {
  const unitW = region.width + GAP;
  const unitH = region.height + GAP;
  const x0 = Math.round(fraction.fx * unitW);
  const y0 = Math.round(fraction.fy * unitH);
  const x1 = Math.round((fraction.fx + fraction.fw) * unitW);
  const y1 = Math.round((fraction.fy + fraction.fh) * unitH);
  return {
    x: region.x + x0,
    y: region.y + y0,
    width: Math.max(1, x1 - x0 - GAP),
    height: Math.max(1, y1 - y0 - GAP),
  };
}

/**
 * Is this rectangle big enough to be worth a panel?
 *
 * Exactly the two floors `panel-layout` already uses to decide whether a free
 * band of canvas is an answer or a sliver. A snap or an arrangement that
 * produces something smaller is refused rather than drawn — a 240px-wide panel
 * wraps every title to three lines and loses half its header controls, and the
 * user asked for a tidier canvas, not a smaller one.
 */
export function honoursFloors(rect: Rect): boolean {
  return rect.width >= MIN_COLUMN_WIDTH && rect.height >= MIN_ROW_HEIGHT;
}

/**
 * The region arrangements and snaps divide.
 *
 * It is the measured `.astral-canvas` box, inset by `EDGE` — the same region
 * `planArrival` tiles. This is the answer to "left half of *what*": of the
 * canvas element, which is also the viewport, because `.astral-canvas` is
 * `overflow: hidden` and therefore has no scrolled extent. A panel dragged past
 * its edge today is clipped, not scrolled to. Were the canvas ever made
 * scrollable, this is the one function that would have to choose, and the
 * choice would still be the viewport: "left half" means the left half of what
 * you can see, or the menu moves panels somewhere you then have to go and find.
 */
export function arrangementRegion(canvas: Size): Rect {
  return usableRegion(canvas);
}

/* ── Planning an arrangement ─────────────────────────────────────────────── */

export interface ArrangementPlan {
  id: ArrangementId;
  /** One rect per slot, in assignment order. Never overlapping. */
  cells: Rect[];
  /**
   * Whether every cell honours both readability floors.
   *
   * False means the canvas is too small for this division. The UI disables the
   * item and says so; `cells` is still returned, correctly computed, so a
   * caller that genuinely wants the cramped version (a test, a future
   * "arrange anyway") has them rather than a null to unwrap.
   */
  feasible: boolean;
}

export function planArrangement(id: ArrangementId, canvas: Size): ArrangementPlan {
  const region = arrangementRegion(canvas);
  const cells = arrangementById(id).slots.map((f) => slotRect(f, region));
  return { id, cells, feasible: cells.every(honoursFloors) };
}

/** Every arrangement with its feasibility at this canvas size, in menu order. */
export function availableArrangements(canvas: Size): ArrangementPlan[] {
  return ARRANGEMENTS.map((a) => planArrangement(a.id, canvas));
}

/**
 * Which panels go in which cell.
 *
 * `leadId` takes slot 0 — it is the panel whose menu was used, and moving it
 * somewhere the user did not look would be the one unforgivable outcome of a
 * menu they opened on it. The remaining slots are filled from `frontToBack`,
 * skipping the lead, so the panels the user has most recently touched are the
 * ones that get arranged and anything buried stays buried.
 *
 * More panels than slots: the extras are not returned and therefore not moved.
 * Fewer panels than slots: the extra cells are left empty — and `freeSlots`
 * below is what later arrivals use to find them.
 */
export function assignArrangement(
  plan: ArrangementPlan,
  leadId: string,
  frontToBack: readonly string[],
): { panelId: string; rect: Rect }[] {
  const order = [leadId, ...frontToBack.filter((id) => id !== leadId)];
  const out: { panelId: string; rect: Rect }[] = [];
  for (let i = 0; i < plan.cells.length && i < order.length; i++) {
    out.push({ panelId: order[i]!, rect: plan.cells[i]! });
  }
  return out;
}

/**
 * The cells of an active arrangement that nothing is sitting in.
 *
 * This is what makes an explicit arrangement *stickier* than an inferred one
 * without making it permanent. `planArrival`'s standing rule is that an arrival
 * never moves a panel the user already has; it chooses between the free band to
 * the right, the free band below, and — when neither is roomy enough to be an
 * answer — the whole canvas, covering what was there. That rule is right for a
 * canvas the user has not spoken about. It is wrong for one he has: if he picked
 * quadrants and has two panels, the two empty quadrants are not "free band to
 * the right of everything", they are *where he said the next thing goes*, and
 * the old rule would have found a 200px strip, rejected it, and covered his
 * arrangement with a full-canvas tiling.
 *
 * So: while an arrangement is active, arrivals take its empty cells first, in
 * order. When the cells run out the arrangement stops helping and
 * `planArrival`'s own rules resume — because at that point the honest situation
 * is "more answers than the shape you chose has room for", and preserving the
 * shape by cramming would punish the question just asked for the sake of a menu
 * click made earlier. The arrangement is dropped entirely as soon as the user
 * moves or resizes any panel by hand (see `store/arrangement.ts`): the shape on
 * screen is no longer the shape he picked, and continuing to place into it would
 * be Astral asserting an arrangement that no longer exists.
 *
 * "Occupied" is `occupiedBoxes` — hidden panels do not block (they are not on
 * the canvas) and minimized ones block only their 36px header strip — so the
 * same two corrections `panel-layout` made apply here for free.
 */
export function freeSlots(plan: ArrangementPlan, panels: readonly ExistingPanel[]): Rect[] {
  const boxes = occupiedBoxes(panels);
  return plan.cells.filter((cell) => !boxes.some((b) => overlaps(cell, b)));
}

/* ── Snapping a dragged panel ────────────────────────────────────────────── */

/**
 * How close to an edge the pointer has to get before a snap is offered.
 *
 * 24 is a mouse number: wide enough to hit without aiming, narrow enough that a
 * panel dragged *along* the edge is not constantly proposing to fill half the
 * canvas. It is a parameter rather than a constant at the call site precisely
 * because it is wrong for touch, where the finger occupies more than 24px and
 * nothing hovers — `TOUCH_SNAP_EDGE` is the value a touch surface passes, and
 * no other part of this model changes between the two.
 */
export const SNAP_EDGE = 24;
export const TOUCH_SNAP_EDGE = 48;

/**
 * How far from the real corner (along the other edge) the pointer may be and
 * still get a quarter, for a mouse (`SNAP_EDGE` hit zone). Scaled by
 * `edge / SNAP_EDGE`, so touch (`TOUCH_SNAP_EDGE`) gets double.
 *
 * It is a fixed reach, not a fraction of the canvas: a panel dragged by its
 * header has the pointer near the top of the canvas, so a proportional band
 * made every side drag a quarter. It must stay below where a header grab
 * point sits (about 60px down), or the side half is unreachable. As on
 * Windows and macOS, anywhere else along a side edge is the half.
 */
export const CORNER_REACH = 48;

export interface SnapOptions {
  /** Hit-zone thickness at the canvas edges. Defaults to `SNAP_EDGE`. */
  edge?: number;
  /**
   * When false, no target is returned at all — the escape hatch for a user who
   * wants to put a panel exactly where they put it. Held down with Alt on the
   * desktop; a touch surface would simply never set it false, since there is no
   * modifier to hold.
   */
  enabled?: boolean;
}

/**
 * The target a drag at this point is proposing, or `null` for none.
 *
 * `point` is in **canvas coordinates** — the same space panel `x`/`y` live in —
 * not client coordinates. Converting is the caller's job because the caller is
 * the only one that knows where the canvas element is on screen, and a geometry
 * module that reads the DOM is a geometry module that cannot be tested at a
 * window size nobody has.
 *
 * A target whose rectangle would break a readability floor is not proposed: at
 * 700px wide there is no "left half", because half of 700 is not a panel. The
 * drag then behaves exactly as it does today and the panel lands where the
 * pointer let go.
 */
export function snapTargetAt(
  point: { x: number; y: number },
  canvas: Size,
  opts: SnapOptions = {},
): SnapTarget | null {
  if (opts.enabled === false) return null;
  const edge = opts.edge ?? SNAP_EDGE;

  const nearLeft = point.x <= edge;
  const nearRight = point.x >= canvas.width - edge;
  const nearTop = point.y <= edge;
  const nearBottom = point.y >= canvas.height - edge;
  if (!nearLeft && !nearRight && !nearTop && !nearBottom) return null;

  const reach = Math.round((CORNER_REACH * edge) / SNAP_EDGE);
  const cornerX = reach;
  const cornerY = reach;
  const inTopBand = point.y <= cornerY;
  const inBottomBand = point.y >= canvas.height - cornerY;
  const inLeftBand = point.x <= cornerX;
  const inRightBand = point.x >= canvas.width - cornerX;

  // Corners first, and from both directions: the top-left corner is reachable
  // by coming down the left edge as well as across the top one, and a user who
  // has to find the exact pixel where two edges meet will decide the feature is
  // broken rather than that they missed.
  let target: SnapTarget | null = null;
  if ((nearLeft && inTopBand) || (nearTop && inLeftBand)) target = 'top-left';
  else if ((nearRight && inTopBand) || (nearTop && inRightBand)) target = 'top-right';
  else if ((nearLeft && inBottomBand) || (nearBottom && inLeftBand)) target = 'bottom-left';
  else if ((nearRight && inBottomBand) || (nearBottom && inRightBand)) target = 'bottom-right';
  else if (nearLeft) target = 'left';
  else if (nearRight) target = 'right';
  // The top edge maximizes inside the canvas, as on the Windows desktop; the
  // top *half* is still one menu pick away.
  else if (nearTop) target = 'fill';
  else if (nearBottom) target = 'bottom';

  if (!target) return null;
  // Offered only if it is a panel when it lands.
  return snapRect(target, canvas) ? target : null;
}

/** The rectangle a target produces, or `null` when it would break a floor. */
export function snapRect(target: SnapTarget, canvas: Size): Rect | null {
  const rect = slotRect(SNAP_FRACTIONS[target], arrangementRegion(canvas));
  return honoursFloors(rect) ? rect : null;
}
