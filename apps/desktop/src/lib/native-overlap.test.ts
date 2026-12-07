import { describe, expect, it } from 'vitest';

import { capHoles, clipRect, computeLayers, MAX_HOLES_PER_TAB, intersects, placePopup, type LayerPanel, type Rect } from './native-overlap';

describe('intersects', () => {
  it('is true for shared area and false for touching edges or empty rects', () => {
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true);
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
    expect(intersects({ x: 0, y: 0, w: 0, h: 10 }, { x: 0, y: 0, w: 10, h: 10 })).toBe(false);
  });
});

/**
 * The screenshot's geometry: a Twitch panel at x 48–1007 / y 27–625 in a
 * 1047×653 window, header ending at 63, the webview filling the body.
 */
const viewport = { width: 1047, height: 653 };
const panel: Rect = { x: 48, y: 27, w: 959, h: 598 };
const button: Rect = { x: 900, y: 34, w: 22, h: 22 };
const webview: Rect = { x: 49, y: 98, w: 957, h: 526 };
const menu = { width: 236, height: 420 };

describe('placePopup', () => {
  it('keeps the conventional dropdown when nothing native is on screen', () => {
    const p = placePopup({ anchor: button, size: menu, viewport, obstacles: [], frame: panel });
    expect(p).toEqual({ left: 922 - 236, top: 62, side: 'below-end', overlaps: false });
  });

  it('opens beside the panel when the spot under the button is a native webview and there is room', () => {
    const narrow: Rect = { x: 48, y: 27, w: 600, h: 598 };
    const anchor: Rect = { x: 600, y: 34, w: 22, h: 22 };
    const wv: Rect = { x: 49, y: 98, w: 598, h: 526 };
    const p = placePopup({ anchor, size: menu, viewport, obstacles: [wv], frame: narrow });
    expect(p.overlaps).toBe(false);
    expect(p.side).toBe('outside-right');
    expect(p.left).toBe(48 + 600 + 6);
    expect(intersects({ x: p.left, y: p.top, w: menu.width, h: menu.height }, wv)).toBe(false);
  });

  it('uses the left side when only the left has room', () => {
    const right: Rect = { x: 400, y: 27, w: 640, h: 598 };
    const anchor: Rect = { x: 1000, y: 34, w: 22, h: 22 };
    const wv: Rect = { x: 401, y: 98, w: 638, h: 526 };
    const p = placePopup({ anchor, size: menu, viewport, obstacles: [wv], frame: right });
    expect(p.side).toBe('outside-left');
    expect(p.left).toBe(400 - 6 - 236);
    expect(p.overlaps).toBe(false);
  });

  it('falls back to the conventional spot, flagged, when no candidate is clear (the screenshot)', () => {
    const p = placePopup({ anchor: button, size: menu, viewport, obstacles: [webview], frame: panel });
    expect(p.side).toBe('below-end');
    expect(p.overlaps).toBe(true);
  });

  it('never picks a spot the clamp pushed onto its own anchor', () => {
    // "above" a button 34px from the top clamps to y=8 — on top of the button.
    const tall = { width: 236, height: 600 };
    const p = placePopup({ anchor: button, size: tall, viewport, obstacles: [webview], frame: panel });
    expect(p.side).not.toBe('above-end');
  });

  it('is clear of a webview that is not under the button', () => {
    // Another panel's webview, far to the left: the dropdown does not cross it.
    const other: Rect = { x: 0, y: 300, w: 300, h: 300 };
    const p = placePopup({ anchor: button, size: menu, viewport, obstacles: [other], frame: panel });
    expect(p).toMatchObject({ side: 'below-end', overlaps: false });
  });
});

describe('computeLayers (#166)', () => {
  const panel = (id: string, z: number, rect: Rect, surface: Rect | null): LayerPanel => ({ id, z, rect, surface });

  it('orders the webviews back to front and masks the back one with the whole panel in front', () => {
    const back = panel('a', 1, { x: 0, y: 0, w: 700, h: 540 }, { x: 0, y: 40, w: 700, h: 500 });
    const front = panel('b', 2, { x: 300, y: 160, w: 700, h: 540 }, { x: 300, y: 200, w: 700, h: 500 });
    const got = computeLayers([front, back], []);
    expect(got.order).toEqual(['a', 'b']);
    // Clipped to the back webview: from (300,160) to its right/bottom edge.
    expect(got.masks.a).toEqual([{ x: 300, y: 160, w: 400, h: 380 }]);
    expect(got.masks.b).toEqual([]);
  });

  it('cuts the front panel header, toolbar, borders and resize grip out of the back page, not just its page', () => {
    // Front panel frame: 36px header + 40px toolbar above its webview, 1px
    // borders and the resize grip below and to the right of it.
    const back = panel('a', 1, { x: 0, y: 0, w: 800, h: 640 }, { x: 0, y: 76, w: 800, h: 560 });
    const frontFrame = { x: 200, y: 100, w: 500, h: 400 };
    const front = panel('b', 2, frontFrame, { x: 201, y: 176, w: 498, h: 320 });
    const hole = computeLayers([back, front], []).masks.a;
    expect(hole).toEqual([frontFrame]);
    const covered = (x: number, y: number) => hole.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
    expect(covered(450, 110)).toBe(true); // header
    expect(covered(450, 150)).toBe(true); // toolbar / URL bar
    expect(covered(200, 300)).toBe(true); // left border
    expect(covered(699, 499)).toBe(true); // resize grip corner
    expect(covered(100, 300)).toBe(false); // the back page's own visible part
  });

  it('masks with a panel in front that has no webview (HTML only) and leaves it out of the order', () => {
    const browser = panel('a', 1, { x: 0, y: 0, w: 500, h: 400 }, { x: 0, y: 40, w: 500, h: 360 });
    const notes = panel('n', 5, { x: 100, y: 100, w: 100, h: 100 }, null);
    const got = computeLayers([browser, notes], []);
    expect(got.order).toEqual(['a']);
    expect(got.masks.a).toEqual([{ x: 100, y: 100, w: 100, h: 100 }]);
  });

  it('cuts open popups out of every webview they cross, and only those', () => {
    const a = panel('a', 1, { x: 0, y: 0, w: 300, h: 300 }, { x: 0, y: 40, w: 300, h: 260 });
    const b = panel('b', 2, { x: 400, y: 0, w: 300, h: 300 }, { x: 400, y: 40, w: 300, h: 260 });
    const menu = { x: 250, y: 50, w: 100, h: 100 };
    const got = computeLayers([a, b], [menu]);
    expect(got.masks.a).toEqual([{ x: 250, y: 50, w: 50, h: 100 }]);
    expect(got.masks.b).toEqual([]);
  });

  it('a panel behind does not mask the one in front, and a panel with no surface is skipped', () => {
    const front = panel('f', 9, { x: 0, y: 0, w: 300, h: 300 }, { x: 0, y: 40, w: 300, h: 260 });
    const back = panel('k', 1, { x: 0, y: 0, w: 300, h: 300 }, null);
    expect(computeLayers([front, back], [])).toEqual({ order: ['f'], masks: { f: [] } });
  });

  it('grows fractional holes to whole pixels so no hairline of page remains', () => {
    expect(clipRect({ x: 10.4, y: 10.6, w: 5.2, h: 5.2 }, { x: 0, y: 0, w: 100, h: 100 })).toEqual({ x: 10, y: 10, w: 6, h: 6 });
    expect(clipRect({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBeNull();
  });
});

describe('computeLayers: shell surfaces and the canvas edge (#185)', () => {
  const panel = (id: string, z: number, rect: Rect, surface: Rect | null): LayerPanel => ({ id, z, rect, surface });
  // A 1200x800 window: 260px workspace sidebar is not open, chat sidebar at x 900, top bar 40px.
  const canvas = { x: 0, y: 40, w: 900, h: 700 };

  it('turns a shell surface over the right side of a webview into a hole clipped to it', () => {
    const a = panel('a', 1, { x: 600, y: 100, w: 500, h: 400 }, { x: 600, y: 140, w: 500, h: 360 });
    const chat = { x: 900, y: 40, w: 300, h: 760 };
    expect(computeLayers([a], [chat]).masks.a).toEqual([{ x: 900, y: 140, w: 200, h: 360 }]);
  });

  it('masks the part of a webview that extends beyond the canvas, on every side', () => {
    const a = panel('a', 1, { x: -50, y: 0, w: 1000, h: 800 }, { x: -50, y: 20, w: 1000, h: 760 });
    const holes = computeLayers([a], [], canvas).masks.a;
    expect(holes).toContainEqual({ x: -50, y: 20, w: 50, h: 760 }); // left of the canvas
    expect(holes).toContainEqual({ x: 900, y: 20, w: 50, h: 760 }); // right of it
    expect(holes).toContainEqual({ x: 0, y: 20, w: 900, h: 20 }); // under the top bar
    expect(holes).toContainEqual({ x: 0, y: 740, w: 900, h: 40 }); // under the input bar
    expect(holes).toHaveLength(4);
  });

  it('adds no hole for a webview that sits inside the canvas', () => {
    const a = panel('a', 1, { x: 100, y: 100, w: 300, h: 300 }, { x: 100, y: 140, w: 300, h: 260 });
    expect(computeLayers([a], [], canvas).masks.a).toEqual([]);
  });

  it('does not repeat an overlay that lies wholly inside the outside part', () => {
    const a = panel('a', 1, { x: 700, y: 100, w: 400, h: 400 }, { x: 700, y: 140, w: 400, h: 360 });
    const chat = { x: 900, y: 40, w: 300, h: 760 };
    const holes = computeLayers([a], [chat], canvas).masks.a;
    expect(holes).toEqual([{ x: 900, y: 140, w: 200, h: 360 }]);
  });

  it('keeps an overlay inside the canvas (a notice) as its own hole', () => {
    const a = panel('a', 1, { x: 100, y: 100, w: 600, h: 500 }, { x: 100, y: 140, w: 600, h: 460 });
    const notice = { x: 500, y: 500, w: 360, h: 120 };
    expect(computeLayers([a], [notice], canvas).masks.a).toEqual([{ x: 500, y: 500, w: 200, h: 100 }]);
  });

  it('leaves the output unchanged without overlays or a canvas', () => {
    const a = panel('a', 1, { x: 0, y: 0, w: 300, h: 300 }, { x: 0, y: 40, w: 300, h: 260 });
    expect(computeLayers([a], [])).toEqual({ order: ['a'], masks: { a: [] } });
  });
});

describe('capHoles (#185)', () => {
  const sq = (x: number, y = 0): Rect => ({ x, y, w: 1, h: 1 });

  it('leaves a short list alone', () => {
    const l = [sq(0), sq(5)];
    expect(capHoles(l)).toEqual(l);
  });

  it('merges overlapping holes into their bounding box when over the limit', () => {
    const l = Array.from({ length: 70 }, (_, i) => ({ x: i, y: 0, w: 2, h: 1 }));
    const out = capHoles(l);
    expect(out.length).toBeLessThanOrEqual(MAX_HOLES_PER_TAB);
    expect(Math.min(...out.map((o) => o.x))).toBe(0);
    expect(Math.max(...out.map((o) => o.x + o.w))).toBe(71);
  });

  it('falls back to the bounding box of the extras and still covers every hole', () => {
    const l = Array.from({ length: 100 }, (_, i) => sq(i * 3, i * 3));
    const out = capHoles(l);
    expect(out).toHaveLength(MAX_HOLES_PER_TAB);
    for (const h of l) {
      expect(out.some((o) => o.x <= h.x && o.y <= h.y && o.x + o.w >= h.x + h.w && o.y + o.h >= h.y + h.h)).toBe(true);
    }
  });

  it('computeLayers never sends more than the limit for one tab', () => {
    const front = Array.from({ length: 80 }, (_, i) => ({ id: `f${i}`, z: 2 + i, rect: sq(i * 3, i * 3), surface: null }));
    const back = { id: 'b', z: 1, rect: { x: 0, y: 0, w: 400, h: 400 }, surface: { x: 0, y: 0, w: 400, h: 400 } };
    expect(computeLayers([back, ...front], []).masks.b!.length).toBeLessThanOrEqual(MAX_HOLES_PER_TAB);
  });
});
