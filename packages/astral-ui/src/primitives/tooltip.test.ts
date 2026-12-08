import { describe, expect, it } from 'vitest';
import { placeTooltip, tipTextFor, TIP_ATTR } from './Tooltip';

const VIEWPORT = { width: 1280, height: 800 };
const TIP = { width: 200, height: 40 };

describe('placeTooltip — the bubble stays on screen', () => {
  it('sits under the control and centred on it', () => {
    const p = placeTooltip({ x: 600, y: 100, width: 40, height: 22 }, TIP, VIEWPORT);
    expect(p.above).toBe(false);
    expect(p.y).toBe(100 + 22 + 8);
    expect(p.x).toBe(600 + 20 - 100);
  });

  it('flips above a control near the bottom edge', () => {
    const p = placeTooltip({ x: 600, y: 770, width: 40, height: 22 }, TIP, VIEWPORT);
    expect(p.above).toBe(true);
    expect(p.y).toBe(770 - 8 - 40);
  });

  it('stays below when neither side fits — a clipped tip beats none', () => {
    const tall = { width: 200, height: 780 };
    const p = placeTooltip({ x: 600, y: 300, width: 40, height: 22 }, tall, VIEWPORT);
    expect(p.above).toBe(false);
  });

  it('clamps rather than flips horizontally at the left edge', () => {
    const p = placeTooltip({ x: 4, y: 100, width: 22, height: 22 }, TIP, VIEWPORT);
    expect(p.x).toBe(8);
  });

  it('clamps at the right edge — the top bar corner is where the icons are', () => {
    const p = placeTooltip({ x: 1250, y: 8, width: 22, height: 22 }, TIP, VIEWPORT);
    expect(p.x).toBe(VIEWPORT.width - 8 - TIP.width);
  });

  it('never leaves the margin even when the tip is wider than the window', () => {
    const wide = { width: 2000, height: 40 };
    const p = placeTooltip({ x: 600, y: 100, width: 40, height: 22 }, wide, VIEWPORT);
    expect(p.x).toBe(8);
  });
});

/** A minimal element stand-in: only the attribute surface this code touches. */
function element(attrs: Record<string, string>, text = ''): Element {
  const store = new Map(Object.entries(attrs));
  return {
    getAttribute: (n: string) => (store.has(n) ? store.get(n)! : null),
    setAttribute: (n: string, v: string) => void store.set(n, v),
    removeAttribute: (n: string) => void store.delete(n),
    hasAttribute: (n: string) => store.has(n),
    get textContent() {
      return text;
    },
    /** For assertions. */
    _attrs: store,
  } as unknown as Element & { _attrs: Map<string, string> };
}

describe('tipTextFor — adopting a title without costing the control its name', () => {
  it('moves `title` out of the way so no platform draws a second bubble', () => {
    const el = element({ title: 'Ask PerseuSoft again', 'aria-label': 'Reload' });
    expect(tipTextFor(el)).toBe('Ask PerseuSoft again');
    expect(el.getAttribute('title')).toBeNull();
    expect(el.getAttribute(TIP_ATTR)).toBe('Ask PerseuSoft again');
  });

  it('leaves an existing aria-label alone — `title` was never the name there', () => {
    const el = element({ title: 'Ask PerseuSoft again', 'aria-label': 'Reload' });
    tipTextFor(el);
    expect(el.getAttribute('aria-label')).toBe('Reload');
  });

  it('becomes the accessible name when the control had none at all', () => {
    const el = element({ title: 'nova' });
    tipTextFor(el);
    expect(el.getAttribute('aria-label')).toBe('nova');
  });

  it('does not rename a control that already reads as its own label', () => {
    const el = element({ title: 'Send this to Astral' }, 'Try it');
    tipTextFor(el);
    expect(el.hasAttribute('aria-label')).toBe(false);
  });

  it('reads the parked text on every hover after the first', () => {
    const el = element({ [TIP_ATTR]: 'Filter what this panel loaded' });
    expect(tipTextFor(el)).toBe('Filter what this panel loaded');
  });

  it('re-adopts when the control rewrites its title (open ↔ close)', () => {
    const el = element({ title: 'Open the menu', 'aria-label': 'Menu' });
    tipTextFor(el);
    el.setAttribute('title', 'Close the menu');
    expect(tipTextFor(el)).toBe('Close the menu');
    expect(el.getAttribute(TIP_ATTR)).toBe('Close the menu');
  });

  it('says nothing for an empty title rather than drawing an empty bubble', () => {
    const el = element({ title: '   ' });
    expect(tipTextFor(el)).toBeNull();
    expect(el.hasAttribute(TIP_ATTR)).toBe(false);
  });

  it('drops a stale tip when a control goes quiet', () => {
    const el = element({ title: 'Expanded', [TIP_ATTR]: 'Expanded' });
    el.setAttribute('title', '');
    expect(tipTextFor(el)).toBeNull();
    expect(el.hasAttribute(TIP_ATTR)).toBe(false);
  });
});

describe('placeTooltip — preferring above (controls over a native webview)', () => {
  it('goes above when asked and there is room', () => {
    const p = placeTooltip({ x: 600, y: 100, width: 40, height: 22 }, TIP, VIEWPORT, 8, 8, 'above');
    expect(p.above).toBe(true);
    expect(p.y).toBe(100 - 8 - 40);
  });

  it('falls back to below when above does not fit', () => {
    const p = placeTooltip({ x: 600, y: 10, width: 40, height: 22 }, TIP, VIEWPORT, 8, 8, 'above');
    expect(p.above).toBe(false);
    expect(p.y).toBe(10 + 22 + 8);
  });
});
