import { describe, expect, it } from 'vitest';

import { intersects, placePopup, type Rect } from './native-overlap';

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
