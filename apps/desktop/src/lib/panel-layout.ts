/**
 * Where panels go, as arithmetic.
 *
 * One sentence producing several panels at once is the product's entire
 * argument, so the moment two services answer together is the moment the canvas
 * has to look deliberate. It did not: a user recorded a demo at 1546×836, asked
 * one question, two services answered, and the two panels landed on top of each
 * other. He dragged one aside by hand before he could film it.
 *
 * The old `findEmptySlot` only knew how to *search*. It tried fixed positions on
 * a 40px lattice at a size the caller had already decided, and when nothing fit
 * it cascaded +40,+40 from the last panel — which is a stack. Two failures, both
 * measurable:
 *
 *   • The lattice missed by three pixels. Canvas 1236 wide, panel 587: the scan
 *     needed `x + w < canvasW`, so the last column it tried was 610, and the
 *     first column clear of the first panel was 613. Short by 3.
 *   • The search was dead code for tall panels. `canvasH` was `innerHeight - 180`
 *     — 656 at that window — while the spawners themselves ask for heights of
 *     652 (chart, detail) to 686 (synthesis). The outer loop's `y + h < canvasH`
 *     is false on the first iteration, so the body never ran at all and *every*
 *     tall panel went straight to the cascade. That is the overlap he filmed.
 *
 * Both come from the same mistake: treating a layout decision as a search
 * problem. Two panels that do not fit at 587px wide fit comfortably at 560, and
 * the agent knows how many panels it is about to create before it creates any of
 * them. So this module does two different things:
 *
 *   `planArrival` — a turn is about to deliver N panels. Split the canvas
 *     between them and size each to its share. Panels from one arrival never
 *     overlap each other, on any canvas that can hold them.
 *   `placeOne` — a single panel arriving on its own. Still a search, but an
 *     exact one: it only considers positions flush against something (an edge,
 *     or GAP away from another panel's edge), because those are the only
 *     positions that can matter. A lattice that misses by three pixels cannot
 *     exist here. If nothing is free at the requested size it shrinks to the
 *     caller's own minimum and tries again; only then does it overlap, and it
 *     does so with the offset that keeps the older panel's header visible.
 *
 * Pure and deliberately DOM-free: every number is an argument, so the awkward
 * cases are assertable — his exact window, a 900px laptop, a canvas genuinely
 * too small for what is asked. The failure here was three pixels in a loop
 * bound, and no screenshot catches that.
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

/**
 * What a spawner wants.
 *
 * `width`/`height` are its generous size — the one it has always chosen from the
 * viewport. `minWidth`/`minHeight` are its own floor, the size below which that
 * kind of panel is not worth drawing; they come from the same `Math.max(...)`
 * the spawner already applies, so nothing new is being invented here. The layout
 * is allowed to move between the two, and to exceed `width` only when it is
 * filling a tile it was given (see `fitCell`).
 */
export interface PanelRequest {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

/** A panel already on the canvas, as the layout sees it. */
export interface ExistingPanel {
  x: number;
  y: number;
  width: number;
  height: number;
  minimized?: boolean | undefined;
  hidden?: boolean | undefined;
}

/** Gap between two panels, and between a panel and the canvas edge. */
export const GAP = 16;
/** Inset from the canvas edge — the old code's `10`, kept. */
export const EDGE = 10;

/**
 * The narrowest column worth splitting the canvas into.
 *
 * 360 is not a taste call: it is the floor `addRawData` already applies to its
 * own panels (`Math.max(360, ...)`), i.e. the narrowest width this app has ever
 * considered a panel readable at. Below it a card list wraps every title to
 * three lines and the header's six controls stop fitting.
 */
export const MIN_COLUMN_WIDTH = 360;

/**
 * The shortest row worth splitting the canvas into. The spawners' own height
 * floors are 320–440; 300 is just under the smallest of them, which is the point
 * where a panel still shows its header plus enough rows to be worth opening.
 */
export const MIN_ROW_HEIGHT = 300;

/**
 * Never more than three columns.
 *
 * At three columns a 1236px canvas gives 390px cells — tight but readable. A
 * fourth column takes it to 288 and the panels become unreadable at exactly the
 * moment the user is being shown how well Astral handles many services at once.
 * Four answers are laid out 2×2 instead, which is both readable and symmetric.
 */
export const MAX_COLUMNS = 3;

/**
 * How wide a panel will grow to fill a tile it was handed.
 *
 * Panels cap their own width at 480–620 depending on kind. A tiled arrival may
 * exceed the caller's own cap up to this value, because two 480px panels with a
 * 146px hole between them read as an accident while two 600px panels filling the
 * canvas read as a decision. Past 620 a text column stops being comfortable, so
 * the cell's leftover space becomes margin instead.
 */
export const PREFERRED_TILE_WIDTH = 620;

/** A minimized panel is drawn as its header only — `FloatingPanel` hardcodes 36px. */
export const MINIMIZED_HEIGHT = 36;

/** How far a last-resort overlap is offset, so the covered panel's header stays clickable. */
const CASCADE_STEP_X = 28;
const CASCADE_STEP_Y = MINIMIZED_HEIGHT;

/**
 * How a panel ended up where it is. Carried so callers (and tests) can tell a
 * deliberate placement from a concession.
 */
export type PlacedVia =
  /** Free space at the size the caller asked for. */
  | 'free'
  /** Free space, but only after shrinking toward the caller's own minimum. */
  | 'shrunk'
  /** Nothing was free: it covers an older panel, offset so that panel's header shows. */
  | 'cascade'
  /** A cell from this turn's arrival plan. */
  | 'tiled';

export interface Placement extends Rect {
  via: PlacedVia;
}

export type ArrivalMode =
  /** A grid: columns while the canvas is wide enough, rows when it is not. */
  | 'tiled'
  /** No readable grid existed; panels are offset so every header is visible. */
  | 'stacked';

export interface ArrivalPlan {
  /** One cell per expected panel, in the order they will arrive. Never overlapping. */
  cells: Rect[];
  mode: ArrivalMode;
  /**
   * Whether the region these cells were laid out in was free of existing panels.
   *
   * When true, a cell that turns out to be occupied (a panel the same turn reused
   * and un-hid, say) may be skipped — the plan was built on the promise of empty
   * space and that promise broke. When false the cells deliberately cover older
   * panels and skipping them would leave the arrival nowhere to go.
   */
  clearOfExisting: boolean;
}

/* ── Geometry primitives ─────────────────────────────────────────────────── */

/** Do these two boxes come closer to each other than `gap`? */
export function tooClose(a: Rect, b: Rect, gap = GAP): boolean {
  return !(
    a.x + a.width + gap <= b.x ||
    b.x + b.width + gap <= a.x ||
    a.y + a.height + gap <= b.y ||
    b.y + b.height + gap <= a.y
  );
}

/** Do these two boxes share any pixel? */
export function overlaps(a: Rect, b: Rect): boolean {
  return tooClose(a, b, 0);
}

/**
 * The boxes on the canvas that a new panel must not land on.
 *
 * Two corrections to what the old code counted:
 *
 *   • A **hidden** panel is not on the canvas at all — it was closed to the
 *     Workspace sidebar and `Canvas` filters it out of the render. The old
 *     overlap test skipped `minimized` and never looked at `hidden`, so an
 *     invisible panel went on reserving a slot on a canvas the user sees as
 *     empty, and new answers were pushed around an obstacle that is not there.
 *   • A **minimized** panel is on the canvas, as a 36px header strip. The old
 *     test skipped it entirely, which let a new panel cover the one strip the
 *     user left behind on purpose to be able to click it again. It now blocks
 *     exactly the pixels it draws.
 */
export function occupiedBoxes(panels: readonly ExistingPanel[]): Rect[] {
  const boxes: Rect[] = [];
  for (const p of panels) {
    if (p.hidden) continue;
    boxes.push({
      x: p.x,
      y: p.y,
      width: p.width,
      height: p.minimized ? MINIMIZED_HEIGHT : p.height,
    });
  }
  return boxes;
}

/** The usable area of a canvas: the canvas inset by `EDGE` on every side. */
export function usableRegion(canvas: Size): Rect {
  return {
    x: EDGE,
    y: EDGE,
    width: Math.max(1, canvas.width - 2 * EDGE),
    height: Math.max(1, canvas.height - 2 * EDGE),
  };
}

/**
 * Size a panel into the cell it was given, and centre it there horizontally.
 *
 * It grows to fill the cell (up to `PREFERRED_TILE_WIDTH`, or its own request if
 * that is larger) and shrinks without limit if the cell is narrower — a cell
 * narrower than the caller's minimum means the canvas itself is that narrow, and
 * a panel wider than the canvas is worse than a cramped one, since its resize
 * grip and the right half of its header would be off screen.
 *
 * Heights are not stretched: a panel's requested height is a considered fraction
 * of the viewport and a row's leftover vertical space is not worth filling with
 * blank panel. It only shrinks, when the grid has more than one row.
 *
 * Top-aligned within the row, because a row of panels of different heights reads
 * as a row when their headers line up and as debris when they do not.
 */
export function fitCell(cell: Rect, req: PanelRequest): Rect {
  const width = Math.min(cell.width, Math.max(req.width, PREFERRED_TILE_WIDTH));
  const height = Math.min(cell.height, req.height);
  return {
    x: cell.x + Math.floor((cell.width - width) / 2),
    y: cell.y,
    width,
    height,
  };
}

/* ── Arrival: N panels from one turn ─────────────────────────────────────── */

interface Grid {
  cells: Rect[];
  cellWidth: number;
  cellHeight: number;
  cols: number;
  rows: number;
}

/**
 * Split a region into `count` cells.
 *
 * Columns first, while the region is wide enough for them — side by side is the
 * arrangement that makes "one question, three services" legible at a glance.
 * When it is not wide enough, the same function produces rows instead, which is
 * the right answer on a narrow window: two full-width panels stacked, both
 * entirely visible, beats two overlapping ones at any width where a second
 * column would be 300px.
 *
 * Returns `null` when the region cannot hold `count` panels at a readable
 * height — the caller then stacks them with an offset, which is the only honest
 * remaining option and is named as such.
 */
function tile(count: number, region: Rect): Grid | null {
  if (count < 1) return null;
  const colsThatFit = Math.floor((region.width + GAP) / (MIN_COLUMN_WIDTH + GAP));
  const rowsThatFit = Math.floor((region.height + GAP) / (MIN_ROW_HEIGHT + GAP));

  // At least one column and one row are always attempted: on a canvas smaller
  // than one readable panel there is no arrangement that helps, and clamping the
  // single panel to the canvas is still better than putting it off the edge.
  const maxCols = Math.max(1, Math.min(colsThatFit, MAX_COLUMNS));
  const maxRows = Math.max(1, rowsThatFit);

  const rows = Math.ceil(count / Math.min(count, maxCols));
  if (rows > maxRows) return null;

  // Re-derive the column count from the row count so the grid is balanced:
  // four panels become 2×2 rather than three on top and one orphan below.
  const cols = Math.ceil(count / rows);

  const cellWidth = Math.floor((region.width - (cols - 1) * GAP) / cols);
  const cellHeight = Math.floor((region.height - (rows - 1) * GAP) / rows);
  if (cellWidth < 1 || cellHeight < 1) return null;

  const cells: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // A short last row is centred, so five answers read as 3 over 2 rather than
    // 3 over 2-pushed-left.
    const inRow = Math.min(cols, count - row * cols);
    const rowWidth = inRow * cellWidth + (inRow - 1) * GAP;
    const rowX = region.x + Math.floor((region.width - rowWidth) / 2);
    cells.push({
      x: rowX + col * (cellWidth + GAP),
      y: region.y + row * (cellHeight + GAP),
      width: cellWidth,
      height: cellHeight,
    });
  }
  return { cells, cellWidth, cellHeight, cols, rows };
}

/**
 * Stack `count` panels with an offset.
 *
 * Reached when no readable grid exists: a window too short for two rows, or more
 * answers than the canvas has room for. Each panel takes the full available
 * width and is stepped down by exactly one header height, so every title bar —
 * the thing you grab, close or reload with — stays visible and clickable. The
 * panels shrink vertically, as far as their own minimum, to buy those steps:
 * three visible headers over three shorter panels beats two panels and one the
 * user cannot find.
 *
 * When even the minimum height leaves no room the offsets wrap back to the top
 * and panels cover each other squarely. That is a real loss and it is stated
 * rather than hidden: at that point the canvas cannot show this many panels at
 * once, and the Workspace sidebar is how you reach the ones underneath.
 */
function stack(count: number, region: Rect, req: PanelRequest): Rect[] {
  const width = Math.min(region.width, Math.max(req.width, PREFERRED_TILE_WIDTH));
  const roomAfterSteps = region.height - Math.max(0, count - 1) * CASCADE_STEP_Y;
  const height = Math.max(
    Math.min(req.minHeight, region.height),
    Math.min(req.height, Math.max(1, roomAfterSteps)),
  );
  const steps = Math.max(0, Math.floor((region.height - height) / CASCADE_STEP_Y));

  const x = region.x + Math.floor((region.width - width) / 2);
  const cells: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const step = steps > 0 ? i % (steps + 1) : 0;
    cells.push({ x, y: region.y + step * CASCADE_STEP_Y, width, height });
  }
  return cells;
}

/**
 * Candidate regions for an arrival, in preference order.
 *
 * The user may already have panels arranged where he wants them, and the line
 * this draws is: **an arrival never moves or resizes a panel the user already
 * has, and never overlaps itself; it avoids older panels when it can do so
 * without cramping itself, and covers them when it cannot.**
 *
 * So the band to the right of everything on screen is tried first, then the band
 * below it, and either is used only if the arrival tiles *readably* inside it —
 * columns no narrower than `MIN_COLUMN_WIDTH`. A 200px strip at the right edge
 * is not an answer; forcing two panels into it to preserve an older panel's
 * position would punish the question the user just asked for the sake of the one
 * he asked before. In that case the arrival takes the whole canvas, tiles it,
 * and comes to the front — the older panels keep their exact position and size,
 * stay listed in the Workspace sidebar, and reappear as soon as the new ones are
 * moved or closed.
 */
function arrivalRegions(canvas: Size, obstacles: readonly Rect[]): Rect[] {
  const full = usableRegion(canvas);
  if (obstacles.length === 0) return [full];

  const right = Math.max(...obstacles.map((o) => o.x + o.width));
  const bottom = Math.max(...obstacles.map((o) => o.y + o.height));

  const bands: Rect[] = [];
  const rightBand: Rect = {
    x: right + GAP,
    y: full.y,
    width: full.x + full.width - (right + GAP),
    height: full.height,
  };
  const bottomBand: Rect = {
    x: full.x,
    y: bottom + GAP,
    width: full.width,
    height: full.y + full.height - (bottom + GAP),
  };
  if (rightBand.width > 0 && rightBand.height > 0) bands.push(rightBand);
  if (bottomBand.width > 0 && bottomBand.height > 0) bands.push(bottomBand);
  // Largest free band first — with both a right and a bottom band available, the
  // roomier one is the one that will not cramp the answer.
  bands.sort((a, b) => b.width * b.height - a.width * a.height);
  return [...bands, full];
}

/**
 * Lay out the panels one turn is about to deliver.
 *
 * `count` is how many answers the turn has in hand. A reused panel consumes no
 * cell (see `takeArrivalCell` in the store), so over-counting costs a slightly
 * narrower panel and never an overlap.
 */
export function planArrival(
  panels: readonly ExistingPanel[],
  count: number,
  req: PanelRequest,
  canvas: Size,
): ArrivalPlan {
  const obstacles = occupiedBoxes(panels);
  const regions = arrivalRegions(canvas, obstacles);

  for (let i = 0; i < regions.length; i++) {
    const region = regions[i]!;
    const isFullCanvas = i === regions.length - 1;
    const grid = tile(count, region);
    if (!grid) continue;
    // A free band has to earn its use: cells at least as large as a panel is
    // readable at, in both axes. A 200px strip down the right edge or an 80px
    // sliver along the bottom is not an answer, and squeezing the question the
    // user just asked into one, to preserve the position of the panel he asked
    // for before, is the wrong trade. The full canvas is used at whatever size
    // it has, because by then there is no alternative left.
    if (!isFullCanvas && (grid.cellWidth < MIN_COLUMN_WIDTH || grid.cellHeight < MIN_ROW_HEIGHT)) continue;
    return {
      cells: grid.cells,
      mode: 'tiled',
      clearOfExisting: !isFullCanvas || obstacles.length === 0,
    };
  }

  return {
    cells: stack(count, usableRegion(canvas), req),
    mode: 'stacked',
    clearOfExisting: obstacles.length === 0,
  };
}

/* ── One panel arriving on its own ───────────────────────────────────────── */

/**
 * Every position worth trying for a box of this size.
 *
 * Flush with the region's top-left, or `GAP` clear of some existing panel's
 * edge. Those are the only positions that can be the *first* free one: any
 * other free position can slide up or left until it is flush with something,
 * and the result is still free. It is also why this cannot miss by three
 * pixels — nothing is rounded to a lattice, the candidates are derived from the
 * obstacles themselves.
 */
function candidatePositions(region: Rect, obstacles: readonly Rect[], size: Size): { x: number; y: number }[] {
  const xs = new Set<number>([region.x]);
  const ys = new Set<number>([region.y]);
  for (const o of obstacles) {
    xs.add(o.x + o.width + GAP);
    xs.add(o.x - size.width - GAP);
    ys.add(o.y + o.height + GAP);
    ys.add(o.y - size.height - GAP);
  }
  const inX = [...xs].filter((x) => x >= region.x && x + size.width <= region.x + region.width).sort((a, b) => a - b);
  const inY = [...ys].filter((y) => y >= region.y && y + size.height <= region.y + region.height).sort((a, b) => a - b);

  const out: { x: number; y: number }[] = [];
  // Top-to-bottom then left-to-right: the same reading order the old scan had,
  // so a lone new panel still appears where users are used to finding it.
  for (const y of inY) for (const x of inX) out.push({ x, y });
  return out;
}

function firstFree(region: Rect, obstacles: readonly Rect[], size: Size): { x: number; y: number } | null {
  for (const pos of candidatePositions(region, obstacles, size)) {
    const box = { ...pos, ...size };
    if (!obstacles.some((o) => tooClose(box, o))) return pos;
  }
  return null;
}

/**
 * The top-left for `size` alone in `region`: centred on an axis when the room
 * left over there cannot hold another panel at the readable minimum (or when
 * `onlyIfNoRoomLeft` is false), flush with the region's origin otherwise. Never above or left of it.
 */
function centreIn(region: Rect, size: Size, onlyIfNoRoomLeft = false): { x: number; y: number } {
  const spareX = Math.max(0, region.width - size.width);
  const spareY = Math.max(0, region.height - size.height);
  const centreX = !onlyIfNoRoomLeft || spareX - GAP < MIN_COLUMN_WIDTH;
  const centreY = !onlyIfNoRoomLeft || spareY - GAP < MIN_ROW_HEIGHT;
  return {
    x: region.x + (centreX ? Math.floor(spareX / 2) : 0),
    y: region.y + (centreY ? Math.floor(spareY / 2) : 0),
  };
}

/**
 * Force a box fully inside the usable region of a canvas: the size is clamped
 * to the region first, then the position is pulled in. For spawners that
 * choose a position of their own (a drill-down beside its source) and must
 * still never end up under the input bar or past the window edge.
 */
export function clampToRegion(box: Rect, canvas: Size): Rect {
  const region = usableRegion(canvas);
  const width = Math.min(box.width, region.width);
  const height = Math.min(box.height, region.height);
  return {
    x: Math.min(Math.max(box.x, region.x), region.x + region.width - width),
    y: Math.min(Math.max(box.y, region.y), region.y + region.height - height),
    width,
    height,
  };
}

/**
 * Place one panel: exactly, or smaller, or — said plainly — on top.
 *
 * Three tiers, in order:
 *
 *   1. The requested size (clamped to the canvas, because a panel taller than
 *      the canvas is how the old search came to be dead code) somewhere free.
 *   2. The caller's own minimum size somewhere free. Shrinking to fit is a
 *      better answer than stacking, and the old code never considered it.
 *   3. Offset from the frontmost panel, covering it, with that panel's header
 *      left visible. Only reached when the canvas has no room for this panel at
 *      its minimum size — at which point every placement overlaps something and
 *      the useful thing is to overlap predictably.
 */
export function placeOne(panels: readonly ExistingPanel[], req: PanelRequest, canvas: Size): Placement {
  const region = usableRegion(canvas);
  const obstacles = occupiedBoxes(panels);

  const requested: Size = {
    width: Math.min(req.width, region.width),
    height: Math.min(req.height, region.height),
  };
  const smallest: Size = {
    width: Math.min(req.minWidth, region.width),
    height: Math.min(req.minHeight, region.height),
  };

  // Nothing on the canvas: centre the panel on each axis where the leftover is
  // too small to host another readable panel anyway (so centring costs nothing
  // and a panel that fills the region sits exactly in it). Where a whole column
  // or row would still fit beside it, it stays flush top-left: a centred lone
  // panel would split the free space into two slivers and the next answer,
  // arriving on its own, would have nowhere to go but on top of it.
  if (obstacles.length === 0) return { ...centreIn(region, requested, true), ...requested, via: 'free' };

  const exact = firstFree(region, obstacles, requested);
  if (exact) return { ...exact, ...requested, via: 'free' };

  if (smallest.width < requested.width || smallest.height < requested.height) {
    const shrunk = firstFree(region, obstacles, smallest);
    if (shrunk) return { ...shrunk, ...smallest, via: 'shrunk' };
  }

  // Reached with an empty canvas only through the branch below.
  const last = obstacles[obstacles.length - 1];
  if (!last) return { ...centreIn(region, requested, true), ...requested, via: 'free' };

  // Offset, then clamped back inside the canvas — a panel pushed 2px past the
  // bottom edge should lose 2px of offset, not all of it. Only when the clamp
  // eats the offset entirely does it go back to the top-left and cover squarely,
  // because at that point the canvas has no room left to be polite in and the
  // Workspace sidebar is how the panel underneath is reached.
  let x = Math.min(last.x + CASCADE_STEP_X, region.x + region.width - requested.width);
  let y = Math.min(last.y + CASCADE_STEP_Y, region.y + region.height - requested.height);
  if (x <= last.x && y <= last.y) {
    x = region.x;
    y = region.y;
  }
  return { x: Math.max(region.x, x), y: Math.max(region.y, y), ...requested, via: 'cascade' };
}
