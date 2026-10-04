import { describe, expect, it } from 'vitest';
import {
  fitCell,
  occupiedBoxes,
  overlaps,
  placeOne,
  planArrival,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  MINIMIZED_HEIGHT,
  type ExistingPanel,
  type PanelRequest,
  type Rect,
  type Size,
} from './panel-layout';

/**
 * Panel geometry, asserted as arithmetic.
 *
 * The bug this file exists for was three pixels in a loop bound and one
 * comparison that made a whole search unreachable. Neither is visible in a
 * screenshot and both are trivially visible in a number, so every case here is a
 * number: the user's own window, a laptop, a window too small for what is asked,
 * and the exact widths that used to fall three pixels short.
 */

/**
 * The canvas the reported bug happened on.
 *
 * His window was 1546×836. The canvas is what is left between the chat sidebar
 * (320 at its default) and the two horizontal bars — 1226×656. The old code
 * guessed 1236×656 from `innerWidth - 310`; the width of that guess was wrong,
 * and the height was *smaller than the panels the app itself asks for*, which is
 * the bigger half of the bug.
 */
const HIS_CANVAS: Size = { width: 1226, height: 656 };

/** What `addRawData` asks for at his window size. */
const SERVICE_PANEL: PanelRequest = { width: 480, height: 602, minWidth: 360, minHeight: 320 };
/** What `spawnSynthesisPanel` asks for at his window size — 686 tall, taller than the canvas. */
const SYNTHESIS_PANEL: PanelRequest = { width: 587, height: 686, minWidth: 420, minHeight: 420 };

const panel = (x: number, y: number, width: number, height: number, flags: Partial<ExistingPanel> = {}): ExistingPanel =>
  ({ x, y, width, height, ...flags });

/** Every pair of boxes, so "nothing overlaps anything" is one assertion. */
function anyOverlap(boxes: readonly Rect[]): boolean {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i]!, boxes[j]!)) return true;
    }
  }
  return false;
}

function inside(box: Rect, canvas: Size): boolean {
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= canvas.width && box.y + box.height <= canvas.height;
}

/** What the store does: plan the turn, then fit each arriving panel into its cell. */
function layOutTurn(existing: ExistingPanel[], count: number, req: PanelRequest, canvas: Size) {
  const plan = planArrival(existing, count, req, canvas);
  return { plan, boxes: plan.cells.map((cell) => fitCell(cell, req)) };
}

describe('two services answering one question — the recorded demo', () => {
  it('lays them side by side instead of on top of each other', () => {
    const { plan, boxes } = layOutTurn([], 2, SERVICE_PANEL, HIS_CANVAS);

    expect(plan.mode).toBe('tiled');
    expect(boxes).toHaveLength(2);
    expect(anyOverlap(boxes)).toBe(false);
    // Side by side: same top edge, different left edge.
    expect(boxes[0]!.y).toBe(boxes[1]!.y);
    expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.width);
  });

  it('sizes them to fit rather than placing a width that cannot fit twice', () => {
    const { boxes } = layOutTurn([], 2, SERVICE_PANEL, HIS_CANVAS);

    // Half the canvas each, gap included — not the 587px that left 3px missing.
    expect(boxes[0]!.width).toBe(595);
    expect(boxes[1]!.width).toBe(595);
    for (const box of boxes) expect(inside(box, HIS_CANVAS)).toBe(true);
  });

  it('does it for the panel kind that used to skip the search entirely', () => {
    // A synthesis panel asks for 686px of height on a 656px canvas. The old
    // outer loop condition (`y + h < canvasH`) was false on its first iteration,
    // so every one of these went straight to the +40,+40 cascade.
    const { plan, boxes } = layOutTurn([], 2, SYNTHESIS_PANEL, HIS_CANVAS);

    expect(plan.mode).toBe('tiled');
    expect(anyOverlap(boxes)).toBe(false);
    for (const box of boxes) expect(inside(box, HIS_CANVAS)).toBe(true);
  });

  it('never overlaps, at any window the app is used at', () => {
    // The guarantee, swept rather than sampled: whenever the canvas can hold two
    // panels at a readable size, two panels from one turn do not overlap.
    for (let width = 760; width <= 2400; width += 7) {
      for (const height of [520, 656, 900, 1200]) {
        const canvas = { width, height };
        const { boxes } = layOutTurn([], 2, SERVICE_PANEL, canvas);
        expect(anyOverlap(boxes), `overlap at ${width}×${height}`).toBe(false);
        for (const box of boxes) expect(inside(box, canvas), `outside at ${width}×${height}`).toBe(true);
      }
    }
  });
});

describe('one panel', () => {
  it('keeps the generous size it asks for', () => {
    const box = placeOne([], SERVICE_PANEL, HIS_CANVAS);

    expect(box.via).toBe('free');
    expect(box.width).toBe(SERVICE_PANEL.width);
    expect(box.height).toBe(SERVICE_PANEL.height);
    expect(box).toMatchObject({ x: 10, y: 10 });
  });

  it('is clamped to the canvas rather than refused by it', () => {
    // 686 requested, 636 of usable height. The old search read this as "no slot
    // anywhere" and cascaded; a 50px trim is the obviously better answer.
    const box = placeOne([], SYNTHESIS_PANEL, HIS_CANVAS);

    expect(box.via).toBe('free');
    expect(box.height).toBe(636);
    expect(inside(box, HIS_CANVAS)).toBe(true);
  });

  it('is placed exactly, not on a lattice that can miss by three pixels', () => {
    // The original arithmetic: canvas 1236 wide, a 587px panel at x=10, and a
    // 40px scan whose last column was 610 when the first clear column was 613.
    const box = placeOne([panel(10, 10, 587, 600)], { ...SYNTHESIS_PANEL, height: 600 }, { width: 1236, height: 656 });

    expect(box.via).toBe('free');
    expect(box.x).toBe(613);
    expect(box.width).toBe(587);
  });

  it('shrinks to its own minimum before it resorts to overlapping', () => {
    // 560 wanted, 500 of free width beside an existing panel, 420 is this kind's
    // own floor. Narrower beats covered.
    const box = placeOne(
      [panel(10, 10, 700, 602)],
      { width: 560, height: 602, minWidth: 420, minHeight: 420 },
      HIS_CANVAS,
    );

    expect(box.via).toBe('shrunk');
    expect(box.width).toBe(420);
    expect(box.x).toBe(726);
    expect(overlaps(box, { x: 10, y: 10, width: 700, height: 602 })).toBe(false);
  });

  it('covers an older panel only when nothing else is left, and stays offset from it', () => {
    // A full canvas: one panel occupying everything usable.
    const full = panel(10, 10, 1206, 636);
    const box = placeOne([full], SERVICE_PANEL, HIS_CANVAS);

    expect(box.via).toBe('cascade');
    // Offset down and across, so what it covers can still be seen and grabbed.
    // One header height is the aim; here the canvas has only 34px of slack left
    // below, so the offset is clamped to that rather than abandoned.
    expect(box.x).toBe(full.x + 28);
    expect(box.y).toBe(44);
    expect(box.y - full.y).toBeLessThanOrEqual(MINIMIZED_HEIGHT);
    expect(inside(box, HIS_CANVAS)).toBe(true);
  });

  it('offsets by a full header height when the canvas has the room', () => {
    const existing = panel(10, 10, 1206, 400);
    const box = placeOne([existing], { width: 1206, height: 400, minWidth: 1206, minHeight: 400 }, HIS_CANVAS);

    expect(box.via).toBe('cascade');
    expect(box.y).toBe(existing.y + MINIMIZED_HEIGHT);
  });
});

describe('three and more answers', () => {
  it('puts three in a row, because that is the whole claim made visible', () => {
    const { plan, boxes } = layOutTurn([], 3, SERVICE_PANEL, HIS_CANVAS);

    expect(plan.mode).toBe('tiled');
    expect(anyOverlap(boxes)).toBe(false);
    expect(new Set(boxes.map((b) => b.y)).size).toBe(1);
    expect(boxes.map((b) => b.width)).toEqual([391, 391, 391]);
    for (const box of boxes) expect(box.width).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
  });

  it('balances four into 2×2 rather than three and an orphan', () => {
    const { boxes } = layOutTurn([], 4, SERVICE_PANEL, HIS_CANVAS);

    expect(anyOverlap(boxes)).toBe(false);
    expect(new Set(boxes.map((b) => b.x)).size).toBe(2);
    expect(new Set(boxes.map((b) => b.y)).size).toBe(2);
    for (const box of boxes) {
      expect(box.height).toBeGreaterThanOrEqual(MIN_ROW_HEIGHT);
      expect(inside(box, HIS_CANVAS)).toBe(true);
    }
  });

  it('centres a short last row', () => {
    const { boxes } = layOutTurn([], 5, SERVICE_PANEL, { width: 1600, height: 900 });

    expect(anyOverlap(boxes)).toBe(false);
    const top = boxes.slice(0, 3);
    const bottom = boxes.slice(3);
    const span = (row: Rect[]) => {
      const left = Math.min(...row.map((b) => b.x));
      const right = Math.max(...row.map((b) => b.x + b.width));
      return (left + right) / 2;
    };
    expect(span(bottom)).toBeCloseTo(span(top), 0);
  });

  it('never stops at three columns worth of answers — the rest go to further rows', () => {
    const { boxes } = layOutTurn([], 6, SERVICE_PANEL, { width: 1600, height: 900 });

    expect(boxes).toHaveLength(6);
    expect(anyOverlap(boxes)).toBe(false);
    expect(new Set(boxes.map((b) => b.y)).size).toBe(2);
  });
});

describe('a narrow window', () => {
  it('stacks into rows instead of columns once a second column would be cramped', () => {
    // 1000px window, chat sidebar open: a 680×656 canvas. Two columns would be
    // 332 wide, under the 360 this app considers readable.
    const canvas: Size = { width: 680, height: 656 };
    const { plan, boxes } = layOutTurn([], 2, SERVICE_PANEL, canvas);

    expect(plan.mode).toBe('tiled');
    expect(anyOverlap(boxes)).toBe(false);
    // One above the other, both fully visible, both the same width.
    expect(boxes[0]!.x).toBe(boxes[1]!.x);
    expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height);
    for (const box of boxes) expect(inside(box, canvas)).toBe(true);
  });

  it('finds the threshold where columns become rows', () => {
    const twoColumns = (width: number) => {
      const { boxes } = layOutTurn([], 2, SERVICE_PANEL, { width, height: 656 });
      return boxes[0]!.y === boxes[1]!.y;
    };
    // Two 360px columns plus a 16px gap plus the 10px inset on each side = 756.
    expect(twoColumns(755)).toBe(false);
    expect(twoColumns(756)).toBe(true);
  });
});

describe('a canvas that cannot hold what is asked', () => {
  it('offsets by one header height per panel, and says that is what it did', () => {
    // 400px tall: not two readable rows, and side by side is already out at this
    // width. Something must overlap; the useful thing is that every header shows.
    const canvas: Size = { width: 680, height: 400 };
    const { plan, boxes } = layOutTurn([], 2, SERVICE_PANEL, canvas);

    expect(plan.mode).toBe('stacked');
    expect(boxes[1]!.y - boxes[0]!.y).toBe(MINIMIZED_HEIGHT);
    expect(boxes[0]!.x).toBe(boxes[1]!.x);
    for (const box of boxes) expect(inside(box, canvas)).toBe(true);
  });

  it('keeps every panel inside the canvas however many are asked for', () => {
    const canvas: Size = { width: 520, height: 380 };
    const { boxes } = layOutTurn([], 9, SERVICE_PANEL, canvas);

    expect(boxes).toHaveLength(9);
    for (const box of boxes) expect(inside(box, canvas)).toBe(true);
  });
});

describe('panels the user already arranged', () => {
  it('uses the free space beside them and leaves them where they are', () => {
    const existing = panel(10, 10, 480, 602);
    const before = { ...existing };
    const { plan, boxes } = layOutTurn([existing], 2, SERVICE_PANEL, HIS_CANVAS);

    expect(plan.clearOfExisting).toBe(true);
    expect(anyOverlap([...boxes, existing])).toBe(false);
    expect(existing).toEqual(before);
  });

  it('covers them rather than cramping the answer, when there is no band worth using', () => {
    // A panel across almost the whole canvas: the strip left at its right is
    // 90px wide and the band under it is 18px tall. Neither is an answer.
    const existing = panel(10, 10, 1100, 602);
    const { plan, boxes } = layOutTurn([existing], 2, SERVICE_PANEL, HIS_CANVAS);

    expect(plan.clearOfExisting).toBe(false);
    // The arrival still never overlaps *itself* — that is the invariant.
    expect(anyOverlap(boxes)).toBe(false);
    for (const box of boxes) expect(inside(box, HIS_CANVAS)).toBe(true);
  });
});

describe('what counts as occupied', () => {
  it('ignores a panel the user closed to the sidebar', () => {
    // A hidden panel is not drawn at all. It used to go on reserving its slot,
    // so answers were pushed around an obstacle on a canvas the user sees empty.
    const hidden = panel(10, 10, 480, 602, { hidden: true });

    expect(occupiedBoxes([hidden])).toEqual([]);
    expect(placeOne([hidden], SERVICE_PANEL, HIS_CANVAS)).toMatchObject({ x: 10, y: 10, via: 'free' });
  });

  it('still avoids a hidden panel once it is shown again', () => {
    const shown = panel(10, 10, 480, 602, { hidden: false });

    expect(placeOne([shown], SERVICE_PANEL, HIS_CANVAS).x).toBe(506);
  });

  it('blocks exactly the header strip a minimized panel draws, and nothing more', () => {
    // The old test skipped minimized panels entirely, which let a new panel cover
    // the one strip the user left on the canvas in order to click it again.
    const collapsed = panel(10, 10, 480, 602, { minimized: true });

    expect(occupiedBoxes([collapsed])).toEqual([{ x: 10, y: 10, width: 480, height: MINIMIZED_HEIGHT }]);

    const box = placeOne([collapsed], SERVICE_PANEL, HIS_CANVAS);
    expect(overlaps(box, { x: 10, y: 10, width: 480, height: MINIMIZED_HEIGHT })).toBe(false);
    // And the 566 pixels below that strip are free for use again.
    expect(box.y).toBeLessThan(10 + 602);
  });
});

describe('fitting a panel into the cell it was given', () => {
  it('grows a panel to fill its share, up to the width text stops being readable at', () => {
    expect(fitCell({ x: 0, y: 0, width: 595, height: 636 }, SERVICE_PANEL).width).toBe(595);
    expect(fitCell({ x: 0, y: 0, width: 900, height: 636 }, SERVICE_PANEL).width).toBe(620);
  });

  it('centres a panel that will not fill its cell', () => {
    const box = fitCell({ x: 100, y: 0, width: 900, height: 636 }, SERVICE_PANEL);
    expect(box.x).toBe(100 + Math.floor((900 - 620) / 2));
  });

  it('shrinks to a cell narrower than the panel would ever choose', () => {
    expect(fitCell({ x: 0, y: 0, width: 300, height: 400 }, SERVICE_PANEL).width).toBe(300);
  });

  it('never stretches a height, only trims one', () => {
    expect(fitCell({ x: 0, y: 0, width: 595, height: 900 }, SERVICE_PANEL).height).toBe(602);
    expect(fitCell({ x: 0, y: 0, width: 595, height: 310 }, SERVICE_PANEL).height).toBe(310);
  });
});
