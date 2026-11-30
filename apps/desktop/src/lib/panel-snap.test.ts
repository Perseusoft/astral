import { describe, expect, it } from 'vitest';
import { GAP, MIN_COLUMN_WIDTH, MIN_ROW_HEIGHT, usableRegion, type Rect, type Size } from './panel-layout';
import { snapRect, snapTargetAt, SNAP_EDGE } from './panel-arrangement';
import {
  clampRatio,
  dividerHandles,
  layoutSnapped,
  parsePanelSnap,
  ratioForNewSnap,
  ratioFromPointer,
  slotOf,
  snapLayoutRect,
  snapShortcut,
  unsnapGeometry,
  withDivider,
  type PanelSnap,
  type SnapSlot,
  type SnappedPanel,
} from './panel-snap';

const WIDE: Size = { width: 1226, height: 656 };
const SMALL: Size = { width: 800, height: 700 };

const snapOf = (slot: SnapSlot, x = 0.5, y = 0.5): PanelSnap => parsePanelSnap({ slot, ratio: { x, y } })!;
const panelAt = (id: string, snap: PanelSnap, canvas: Size): SnappedPanel => ({ id, snap, ...snapLayoutRect(snap, canvas) });
const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;

describe('drag zones (usable region, chat bar excluded)', () => {
  const mid = { x: WIDE.width / 2, y: WIDE.height / 2 };

  it('left and right edges are halves, corners are quarters, top edge fills the canvas', () => {
    expect(snapTargetAt({ x: 2, y: mid.y }, WIDE)).toBe('left');
    expect(snapTargetAt({ x: WIDE.width - 2, y: mid.y }, WIDE)).toBe('right');
    expect(snapTargetAt({ x: 4, y: 40 }, WIDE)).toBe('top-left');
    expect(snapTargetAt({ x: WIDE.width - 4, y: 40 }, WIDE)).toBe('top-right');
    expect(snapTargetAt({ x: 4, y: WIDE.height - 40 }, WIDE)).toBe('bottom-left');
    expect(snapTargetAt({ x: WIDE.width - 4, y: WIDE.height - 40 }, WIDE)).toBe('bottom-right');
    expect(snapTargetAt({ x: mid.x, y: 2 }, WIDE)).toBe('fill');
  });

  it('proposes nothing away from the edges or with snapping disabled (Alt)', () => {
    expect(snapTargetAt(mid, WIDE)).toBeNull();
    expect(snapTargetAt({ x: SNAP_EDGE + 1, y: mid.y }, WIDE)).toBeNull();
    expect(snapTargetAt({ x: 2, y: mid.y }, WIDE, { enabled: false })).toBeNull();
  });

  it('every zone lands inside the usable region, which is the canvas above the chat bar', () => {
    const region = usableRegion(WIDE);
    for (const target of ['left', 'right', 'fill', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      const r = snapRect(target, WIDE)!;
      expect(r.x).toBeGreaterThanOrEqual(region.x);
      expect(r.y).toBeGreaterThanOrEqual(region.y);
      expect(right(r)).toBeLessThanOrEqual(region.x + region.width);
      expect(bottom(r)).toBeLessThanOrEqual(region.y + region.height);
    }
    expect(snapRect('fill', WIDE)).toEqual(region);
  });
});

describe('slot geometry', () => {
  it('at the default ratio each slot equals the plain snap rectangle', () => {
    for (const slot of ['fill', 'left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      expect(snapLayoutRect(snapOf(slot), WIDE)).toEqual(snapRect(slot, WIDE));
    }
  });

  it('quarters tile the region with exactly one GAP between neighbours', () => {
    const [tl, tr, bl, br] = (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((s) => snapLayoutRect(snapOf(s, 0.4, 0.6), WIDE));
    expect(tr!.x - right(tl!)).toBe(GAP);
    expect(br!.x - right(bl!)).toBe(GAP);
    expect(bl!.y - bottom(tl!)).toBe(GAP);
    expect(br!.y - bottom(tr!)).toBe(GAP);
    const region = usableRegion(WIDE);
    expect(right(tr!)).toBe(region.x + region.width);
    expect(bottom(bl!)).toBe(region.y + region.height);
  });

  it('thirds are not slots', () => {
    expect(slotOf('left-third')).toBeNull();
    expect(slotOf('top-left')).toBe('top-left');
  });
});

describe('shared divider', () => {
  it('moving the divider resizes both sides with no gap and no overlap, for any ratio', () => {
    for (const ratio of [0.35, 0.5, 0.62, 0.7]) {
      const L = snapLayoutRect(snapOf('left', ratio), WIDE);
      const R = snapLayoutRect(snapOf('right', ratio), WIDE);
      expect(R.x - right(L)).toBe(GAP);
      expect(L.width + GAP + R.width).toBe(usableRegion(WIDE).width);
    }
  });

  it('withDivider changes every snapped panel on that axis and nothing else', () => {
    const panels: SnappedPanel[] = [
      panelAt('a', snapOf('top-left'), WIDE),
      panelAt('b', snapOf('bottom-left'), WIDE),
      panelAt('c', snapOf('right'), WIDE),
      { id: 'free', x: 5, y: 5, width: 400, height: 300 },
    ];
    const changes = withDivider(panels, 'x', 0.6);
    expect(changes.map((c) => c.id).sort()).toEqual(['a', 'b', 'c']);
    expect(changes.every((c) => c.snap.ratio.x === 0.6)).toBe(true);
    // A horizontal divider does not move a plain half.
    expect(withDivider(panels, 'y', 0.4).map((c) => c.id).sort()).toEqual(['a', 'b']);
  });

  it('on a quarter layout the vertical divider keeps both columns aligned', () => {
    const moved = withDivider(
      (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((s, i) => panelAt(`p${i}`, snapOf(s), WIDE)),
      'x',
      0.4,
    );
    const rects = moved.map((m) => snapLayoutRect(m.snap, WIDE));
    expect(rects[0]!.width).toBe(rects[2]!.width);
    expect(rects[1]!.x).toBe(rects[3]!.x);
    expect(rects[1]!.x - right(rects[0]!)).toBe(GAP);
  });

  it('clamps the divider so neither side goes under its minimum', () => {
    const r = clampRatio('x', 0.02, WIDE);
    expect(snapLayoutRect(snapOf('left', r), WIDE).width).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
    const r2 = clampRatio('x', 0.99, WIDE);
    expect(snapLayoutRect(snapOf('right', r2), WIDE).width).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
    const ry = clampRatio('y', 0.01, SMALL);
    expect(snapLayoutRect(snapOf('top', 0.5, ry), SMALL).height).toBeGreaterThanOrEqual(MIN_ROW_HEIGHT);
  });

  it('honours a larger minimum from a panel that needs more room', () => {
    const r = clampRatio('x', 0.1, WIDE, { width: 500, height: MIN_ROW_HEIGHT });
    expect(snapLayoutRect(snapOf('left', r), WIDE).width).toBeGreaterThanOrEqual(500);
  });

  it('goes back to the middle when the canvas cannot hold two minimums', () => {
    expect(clampRatio('x', 0.1, { width: 500, height: 600 })).toBe(0.5);
  });

  it('turns a pointer position into the ratio that centres the gap under it', () => {
    const region = usableRegion(WIDE);
    const ratio = ratioFromPointer('x', region.x + 500, WIDE);
    const L = snapLayoutRect(snapOf('left', ratio), WIDE);
    expect(Math.abs(L.width + GAP / 2 - 500)).toBeLessThanOrEqual(1);
  });

  it('a new panel snapped later joins the group divider instead of the middle', () => {
    const existing = [panelAt('a', snapOf('left', 0.4), WIDE)];
    expect(ratioForNewSnap('right', existing)).toEqual({ x: 0.4, y: 0.5 });
    expect(ratioForNewSnap('top', existing).x).toBe(0.5);
    expect(ratioForNewSnap('right', [])).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('handles', () => {
  it('shows a vertical handle only when both sides have a panel, in the gap between them', () => {
    const a = panelAt('a', snapOf('left', 0.4), WIDE);
    const b = panelAt('b', snapOf('right', 0.4), WIDE);
    expect(dividerHandles([a], WIDE)).toEqual([]);
    const [h] = dividerHandles([a, b], WIDE);
    expect(h!.axis).toBe('x');
    expect(h!.rect.x).toBe(right(a));
    expect(h!.rect.width).toBe(GAP);
    expect(right(h!.rect)).toBe(b.x);
  });

  it('a four-quarter layout has both handles; hidden or minimized panels do not count', () => {
    const qs = (['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((s, i) => panelAt(`p${i}`, snapOf(s), WIDE));
    expect(dividerHandles(qs, WIDE).map((h) => h.axis).sort()).toEqual(['x', 'y']);
    const hidden = qs.map((p, i) => (i === 1 || i === 3 ? { ...p, hidden: true } : p));
    // Only the left column is left, so only the horizontal divider remains.
    expect(dividerHandles(hidden, WIDE).map((h) => h.axis)).toEqual(['y']);
  });
});

describe('window resize', () => {
  it('recomputes every snapped panel proportionally and skips the ones already right', () => {
    const panels = [panelAt('a', snapOf('left', 0.4), WIDE), panelAt('b', snapOf('right', 0.4), WIDE)];
    expect(layoutSnapped(panels, WIDE)).toEqual([]);
    const moves = layoutSnapped(panels, SMALL);
    expect(moves).toHaveLength(2);
    const [a, b] = moves.map((m) => m.rect);
    expect(right(b!)).toBe(usableRegion(SMALL).x + usableRegion(SMALL).width);
    expect(b!.x - right(a!)).toBe(GAP);
    // 0.4 of the region, not 0.4 of the old pixels.
    expect(a!.width).toBe(Math.round(0.4 * (usableRegion(SMALL).width + GAP)) - GAP);
  });

  it('ignores panels that are not snapped', () => {
    expect(layoutSnapped([{ id: 'x', x: 0, y: 0, width: 10, height: 10 }], SMALL)).toEqual([]);
  });
});

describe('unlink', () => {
  it('pulling a panel out gives back its pre-snap size, held where the pointer grabbed it', () => {
    const current = { x: 10, y: 10, width: 600, height: 636 };
    const box = unsnapGeometry({ x: 310, y: 30 }, current, { width: 400, height: 300 }, WIDE);
    expect(box.width).toBe(400);
    expect(box.height).toBe(300);
    expect(box.x).toBe(310 - 0.5 * 400);
  });

  it('keeps the restored panel on the canvas', () => {
    const box = unsnapGeometry({ x: 5, y: 5 }, { x: 0, y: 0, width: 600, height: 600 }, { width: 400, height: 300 }, WIDE);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
  });
});

describe('persistence', () => {
  it('round-trips through JSON and derives the kind from the slot', () => {
    const snap = snapOf('top-right', 0.4, 0.6);
    expect(snap.kind).toBe('quarter');
    expect(parsePanelSnap(JSON.parse(JSON.stringify(snap)))).toEqual(snap);
    expect(snapOf('fill').kind).toBe('full');
    expect(snapOf('left').kind).toBe('half');
  });

  it('rejects junk and bounds the ratio', () => {
    expect(parsePanelSnap(null)).toBeNull();
    expect(parsePanelSnap({ slot: 'nowhere' })).toBeNull();
    expect(parsePanelSnap({ slot: 'left', ratio: { x: 5, y: -1 } })!.ratio).toEqual({ x: 0.95, y: 0.05 });
    expect(parsePanelSnap({ slot: 'left' })!.ratio).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('keyboard', () => {
  const ev = (code: string, extra: Partial<KeyboardEvent> = {}) => ({ code, ctrlKey: true, altKey: true, metaKey: false, shiftKey: false, ...extra });

  it('maps arrows and U/I/J/K', () => {
    expect(snapShortcut(ev('ArrowLeft'))).toEqual({ snap: 'left' });
    expect(snapShortcut(ev('ArrowRight'))).toEqual({ snap: 'right' });
    expect(snapShortcut(ev('ArrowUp'))).toEqual({ snap: 'fill' });
    expect(snapShortcut(ev('ArrowDown'))).toEqual({ restore: true });
    expect(snapShortcut(ev('KeyU'))).toEqual({ snap: 'top-left' });
    expect(snapShortcut(ev('KeyI'))).toEqual({ snap: 'top-right' });
    expect(snapShortcut(ev('KeyJ'))).toEqual({ snap: 'bottom-left' });
    expect(snapShortcut(ev('KeyK'))).toEqual({ snap: 'bottom-right' });
  });

  it('needs exactly Ctrl+Alt', () => {
    expect(snapShortcut(ev('ArrowLeft', { altKey: false }))).toBeNull();
    expect(snapShortcut(ev('ArrowLeft', { ctrlKey: false }))).toBeNull();
    expect(snapShortcut(ev('ArrowLeft', { metaKey: true }))).toBeNull();
    expect(snapShortcut(ev('ArrowLeft', { shiftKey: true }))).toBeNull();
    expect(snapShortcut(ev('KeyA'))).toBeNull();
  });
});
