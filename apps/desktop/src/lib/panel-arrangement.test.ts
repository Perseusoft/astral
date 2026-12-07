import { describe, expect, it } from 'vitest';
import {
  ARRANGEMENTS,
  MOVE_RESIZE_TARGETS,
  CORNER_REACH,
  SNAP_EDGE,
  SNAP_FRACTIONS,
  TOUCH_SNAP_EDGE,
  arrangementRegion,
  assignArrangement,
  availableArrangements,
  freeSlots,
  honoursFloors,
  planArrangement,
  slotRect,
  snapRect,
  snapTargetAt,
  type ArrangementId,
  type SnapTarget,
} from './panel-arrangement';
import {
  EDGE,
  GAP,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  overlaps,
  type ExistingPanel,
  type Rect,
  type Size,
} from './panel-layout';

/**
 * The arrangement model, asserted as arithmetic — the same discipline
 * `panel-layout.test.ts` applies, for the same reason: the interesting failures
 * here are a pixel of rounding slack and a cell that is one pixel under a
 * readability floor, and neither is visible in a screenshot.
 *
 * What these tests do NOT cover is said plainly in the report and repeated here:
 * nothing below touches a pointer. `snapTargetAt` is tested as a function from a
 * point to a target, which is exactly what it is; whether a real mouse drag
 * produces the right points, whether the preview paints where the preview
 * should, and whether an HTML5 `drop` fires at all in the Tauri WebView are not
 * testable this way and were checked by hand or not at all.
 */

/** The canvas from `panel-layout.test.ts` — a 1546×836 window with the chat open. */
const WIDE: Size = { width: 1226, height: 656 };
/** A 1280×800 laptop with the chat open: 960 × 620 of canvas. */
const LAPTOP: Size = { width: 960, height: 620 };
/** Narrow enough that nothing with two columns fits. */
const NARROW: Size = { width: 700, height: 900 };
/** Short enough that nothing with two rows fits. */
const SHORT: Size = { width: 1400, height: 560 };

const panel = (x: number, y: number, width: number, height: number, flags: Partial<ExistingPanel> = {}): ExistingPanel =>
  ({ x, y, width, height, ...flags });

function anyOverlap(boxes: readonly Rect[]): boolean {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i]!, boxes[j]!)) return true;
    }
  }
  return false;
}

describe('the tables are well formed', () => {
  it('every fraction stays inside the unit square', () => {
    for (const [name, f] of Object.entries(SNAP_FRACTIONS)) {
      expect(f.fw, name).toBeGreaterThan(0);
      expect(f.fh, name).toBeGreaterThan(0);
      expect(f.fx, name).toBeGreaterThanOrEqual(0);
      expect(f.fy, name).toBeGreaterThanOrEqual(0);
      expect(f.fx + f.fw, name).toBeLessThanOrEqual(1);
      expect(f.fy + f.fh, name).toBeLessThanOrEqual(1);
    }
  });

  it('every arrangement id resolves, and none is listed twice', () => {
    const ids = ARRANGEMENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(() => planArrangement(id, WIDE)).not.toThrow();
  });

  it('the move-and-resize list only names real targets', () => {
    for (const target of MOVE_RESIZE_TARGETS) {
      expect(SNAP_FRACTIONS[target]).toBeDefined();
    }
  });

  it('touch hit zones are larger than mouse ones', () => {
    // The whole claim that this model is expressible on touch rests on the hit
    // zone being a parameter. If these ever become equal, that claim is false.
    expect(TOUCH_SNAP_EDGE).toBeGreaterThan(SNAP_EDGE);
  });
});

describe('slotRect', () => {
  const region = arrangementRegion(WIDE);

  it('insets the region by EDGE, like every other placement', () => {
    expect(region).toEqual({ x: EDGE, y: EDGE, width: 1226 - 2 * EDGE, height: 656 - 2 * EDGE });
  });

  it('fills the region exactly: two halves plus one gap', () => {
    const left = slotRect(SNAP_FRACTIONS.left, region);
    const right = slotRect(SNAP_FRACTIONS.right, region);
    expect(left.x).toBe(region.x);
    expect(right.x + right.width).toBe(region.x + region.width);
    expect(right.x - (left.x + left.width)).toBe(GAP);
    expect(left.width + GAP + right.width).toBe(region.width);
  });

  it('fills the region exactly: three thirds plus two gaps', () => {
    const thirds = (['left-third', 'centre-third', 'right-third'] as const).map((k) =>
      slotRect(SNAP_FRACTIONS[k], region),
    );
    expect(thirds[0]!.x).toBe(region.x);
    expect(thirds[2]!.x + thirds[2]!.width).toBe(region.x + region.width);
    expect(thirds.reduce((n, r) => n + r.width, 0) + 2 * GAP).toBe(region.width);
    // The three cells are 391/392/391 at this width — a pixel of difference
    // between them, and none of it leaked to the right edge.
    expect(thirds.map((r) => r.width)).toEqual([391, 392, 391]);
  });

  it('fill is the whole region', () => {
    expect(slotRect(SNAP_FRACTIONS.fill, region)).toEqual(region);
  });

  it('survives an odd-sized region without losing a pixel at the far edge', () => {
    const odd: Rect = { x: 7, y: 3, width: 1001, height: 777 };
    for (const id of ARRANGEMENTS.map((a) => a.id)) {
      const cells = arrangementCells(id, odd);
      for (const c of cells) {
        expect(c.x).toBeGreaterThanOrEqual(odd.x);
        expect(c.y).toBeGreaterThanOrEqual(odd.y);
        expect(c.x + c.width).toBeLessThanOrEqual(odd.x + odd.width);
        expect(c.y + c.height).toBeLessThanOrEqual(odd.y + odd.height);
      }
      expect(anyOverlap(cells), id).toBe(false);
    }
  });

  function arrangementCells(id: ArrangementId, region: Rect): Rect[] {
    return ARRANGEMENTS.find((a) => a.id === id)!.slots.map((f) => slotRect(f, region));
  }
});

describe('planArrangement at real window sizes', () => {
  it('a 1226x656 canvas gives readable cells for every arrangement', () => {
    for (const plan of availableArrangements(WIDE)) {
      expect(plan.feasible, plan.id).toBe(true);
      expect(anyOverlap(plan.cells), plan.id).toBe(false);
      for (const c of plan.cells) expect(honoursFloors(c), `${plan.id} ${JSON.stringify(c)}`).toBe(true);
    }
  });

  it('names the exact cells quadrants produces at 1226x656', () => {
    const { cells } = planArrangement('quadrants', WIDE);
    expect(cells).toEqual([
      { x: 10, y: 10, width: 595, height: 310 },
      { x: 621, y: 10, width: 595, height: 310 },
      { x: 10, y: 336, width: 595, height: 310 },
      { x: 621, y: 336, width: 595, height: 310 },
    ]);
    // 310 is ten pixels of headroom over the row floor. That is how close his
    // window is to losing four-up, and why the narrow cases below matter.
    expect(cells[0]!.height - MIN_ROW_HEIGHT).toBe(10);
  });

  it('a 960x620 laptop canvas keeps columns and loses rows', () => {
    const by = Object.fromEntries(availableArrangements(LAPTOP).map((p) => [p.id, p]));
    expect(by['two-up']!.feasible).toBe(true);
    expect(by['two-up']!.cells[0]!.width).toBe(462);
    // 620 of canvas is 600 of region; halved it is 292, eight pixels under the
    // floor. Two stacked panels there would each show a header and four rows.
    expect(by['stacked-two']!.feasible).toBe(false);
    expect(by['stacked-two']!.cells[0]!.height).toBe(292);
    expect(by['quadrants']!.feasible).toBe(false);
    expect(by['three-up']!.feasible).toBe(false);
    expect(by['focus-left']!.feasible).toBe(false);
    expect(by['fill']!.feasible).toBe(true);
  });

  it('a 700px-wide canvas cannot honour four-up, and says so rather than cramming', () => {
    const by = Object.fromEntries(availableArrangements(NARROW).map((p) => [p.id, p]));
    // What the user is offered at this width: fill, and two stacked panels.
    const offered = availableArrangements(NARROW).filter((p) => p.feasible).map((p) => p.id);
    expect(offered).toEqual(['fill', 'stacked-two']);
    // And what the refused ones would have produced, so the refusal is a number
    // and not an opinion: a 332px column, 28px under the floor.
    expect(by['quadrants']!.cells[0]!.width).toBe(332);
    expect(MIN_COLUMN_WIDTH - by['quadrants']!.cells[0]!.width).toBe(28);
    expect(by['two-up']!.feasible).toBe(false);
    expect(by['three-up']!.feasible).toBe(false);
  });

  it('a short wide canvas keeps columns and refuses anything with two rows', () => {
    const offered = availableArrangements(SHORT).filter((p) => p.feasible).map((p) => p.id);
    expect(offered).toEqual(['fill', 'two-up', 'three-up']);
  });

  it('fill is feasible on any canvas that can hold one readable panel', () => {
    expect(planArrangement('fill', { width: 420, height: 360 }).feasible).toBe(true);
    // And refused below that, which is the honest answer: there is no
    // arrangement of a canvas too small for a single panel.
    expect(planArrangement('fill', { width: 300, height: 360 }).feasible).toBe(false);
  });
});

describe('assignArrangement', () => {
  const plan = planArrangement('quadrants', WIDE);

  it('gives the panel whose menu was used the first cell', () => {
    const out = assignArrangement(plan, 'c', ['a', 'b', 'c', 'd']);
    expect(out[0]).toEqual({ panelId: 'c', rect: plan.cells[0] });
    expect(out.map((o) => o.panelId)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('never names a panel twice, even when the lead is also in the z-order', () => {
    const out = assignArrangement(plan, 'a', ['a', 'b']);
    expect(out.map((o) => o.panelId)).toEqual(['a', 'b']);
  });

  it('leaves panels past the last slot alone', () => {
    const twoUp = planArrangement('two-up', WIDE);
    const out = assignArrangement(twoUp, 'a', ['a', 'b', 'c', 'd']);
    expect(out.map((o) => o.panelId)).toEqual(['a', 'b']);
  });

  it('leaves cells empty when there are fewer panels than slots', () => {
    const out = assignArrangement(plan, 'a', ['a', 'b']);
    expect(out).toHaveLength(2);
  });
});

describe('freeSlots — where the next answer goes while an arrangement is active', () => {
  const plan = planArrangement('quadrants', WIDE);

  it('is every cell on an empty canvas', () => {
    expect(freeSlots(plan, [])).toEqual(plan.cells);
  });

  it('is the cells nothing is sitting in', () => {
    const occupied = plan.cells.slice(0, 2).map((c) => panel(c.x, c.y, c.width, c.height));
    expect(freeSlots(plan, occupied)).toEqual(plan.cells.slice(2));
  });

  it('does not count a hidden panel, which is not on the canvas', () => {
    const c = plan.cells[0]!;
    expect(freeSlots(plan, [panel(c.x, c.y, c.width, c.height, { hidden: true })])).toEqual(plan.cells);
  });

  it('counts a minimized panel as the 36px strip it actually draws', () => {
    const c = plan.cells[0]!;
    // Minimized in the top-left cell blocks the top-left cell and nothing else.
    const left = freeSlots(plan, [panel(c.x, c.y, c.width, c.height, { minimized: true })]);
    expect(left).toEqual(plan.cells.slice(1));
  });

  it('is empty when the arrangement is full, which is when it stops helping', () => {
    const occupied = plan.cells.map((c) => panel(c.x, c.y, c.width, c.height));
    expect(freeSlots(plan, occupied)).toEqual([]);
  });
});

describe('snapTargetAt', () => {
  const mid = { x: WIDE.width / 2, y: WIDE.height / 2 };

  it('proposes nothing in the middle of the canvas', () => {
    expect(snapTargetAt(mid, WIDE)).toBeNull();
  });

  it('proposes the halves from the middle of each edge', () => {
    const cases: [{ x: number; y: number }, SnapTarget][] = [
      [{ x: 2, y: mid.y }, 'left'],
      [{ x: WIDE.width - 2, y: mid.y }, 'right'],
      [{ x: mid.x, y: 2 }, 'fill'],
      [{ x: mid.x, y: WIDE.height - 2 }, 'bottom'],
    ];
    for (const [point, expected] of cases) expect(snapTargetAt(point, WIDE)).toBe(expected);
  });

  it('proposes the quadrant from either edge of a corner', () => {
    // Coming down the left edge...
    expect(snapTargetAt({ x: 4, y: 40 }, WIDE)).toBe('top-left');
    // ...and across the top edge. Both have to work or the corner feels broken.
    expect(snapTargetAt({ x: 40, y: 4 }, WIDE)).toBe('top-left');
    expect(snapTargetAt({ x: WIDE.width - 4, y: WIDE.height - 40 }, WIDE)).toBe('bottom-right');
    expect(snapTargetAt({ x: WIDE.width - 40, y: WIDE.height - 4 }, WIDE)).toBe('bottom-right');
  });

  it('offers the half, not a quarter, along the side edges away from the corner', () => {
    const BIG: Size = { width: 1400, height: 900 };
    // The reported case: a header grab point is near the top of the canvas.
    expect(snapTargetAt({ x: 5, y: 60 }, BIG)).toBe('left');
    expect(snapTargetAt({ x: 5, y: 800 }, BIG)).toBe('left');
    expect(snapTargetAt({ x: 1395, y: 450 }, BIG)).toBe('right');
    expect(snapTargetAt({ x: 5, y: 20 }, BIG)).toBe('top-left');
    expect(snapTargetAt({ x: 5, y: 880 }, BIG)).toBe('bottom-left');
    expect(snapTargetAt({ x: 700, y: 5 }, BIG)).toBe('fill');
  });

  it('switches from half to quarter exactly at the corner reach', () => {
    expect(snapTargetAt({ x: 5, y: CORNER_REACH }, WIDE)).toBe('top-left');
    expect(snapTargetAt({ x: 5, y: CORNER_REACH + 1 }, WIDE)).toBe('left');
    // Touch doubles the reach together with the hit zone.
    expect(snapTargetAt({ x: 5, y: CORNER_REACH + 1 }, WIDE, { edge: TOUCH_SNAP_EDGE })).toBe('top-left');
  });

  it('stops exactly at the hit zone', () => {
    expect(snapTargetAt({ x: SNAP_EDGE, y: mid.y }, WIDE)).toBe('left');
    expect(snapTargetAt({ x: SNAP_EDGE + 1, y: mid.y }, WIDE)).toBeNull();
  });

  it('honours a wider hit zone, which is how touch uses the same function', () => {
    const justInsideTouch = { x: TOUCH_SNAP_EDGE - 1, y: mid.y };
    expect(snapTargetAt(justInsideTouch, WIDE)).toBeNull();
    expect(snapTargetAt(justInsideTouch, WIDE, { edge: TOUCH_SNAP_EDGE })).toBe('left');
  });

  it('proposes nothing at all when snapping is suppressed', () => {
    expect(snapTargetAt({ x: 2, y: mid.y }, WIDE, { enabled: false })).toBeNull();
  });

  it('proposes nothing where the result would be an unreadable panel', () => {
    // 700px wide: half of it is 332, under the column floor. The drag is left
    // alone rather than snapped into something worse than where it was going.
    expect(snapTargetAt({ x: 2, y: NARROW.height / 2 }, NARROW)).toBeNull();
    expect(snapRect('left', NARROW)).toBeNull();
    // The bottom edge of that same canvas still works — 880/2 is a tall panel.
    expect(snapTargetAt({ x: NARROW.width / 2, y: NARROW.height - 2 }, NARROW)).toBe('bottom');
  });

  it('agrees with the arrangement cells it shares a model with', () => {
    // A panel snapped to the top-left corner must land in exactly the cell
    // quadrants would have given it. If these ever disagree, an arrangement and
    // a snap are two models again.
    const quad = planArrangement('quadrants', WIDE);
    expect(snapRect('top-left', WIDE)).toEqual(quad.cells[0]);
    expect(snapRect('bottom-right', WIDE)).toEqual(quad.cells[3]);
    const twoUp = planArrangement('two-up', WIDE);
    expect(snapRect('left', WIDE)).toEqual(twoUp.cells[0]);
    expect(snapRect('right', WIDE)).toEqual(twoUp.cells[1]);
  });
});
