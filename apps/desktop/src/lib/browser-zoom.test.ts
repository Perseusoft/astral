import { describe, expect, it } from 'vitest';
import {
  ZOOM_STEPS, ZOOM_STORAGE_KEY, loadZoomFor, saveZoomFor, stepZoom, zoomActionForKey, zoomOriginOf, zoomPercent,
} from './browser-zoom';

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(ZOOM_STORAGE_KEY, initial);
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('stepZoom', () => {
  it('walks the ladder up and down from 100 %', () => {
    expect(stepZoom(1, 'in')).toBe(1.1);
    expect(stepZoom(1.1, 'in')).toBe(1.25);
    expect(stepZoom(1, 'out')).toBe(0.9);
    expect(stepZoom(0.9, 'out')).toBe(0.8);
  });
  it('reset is 1', () => {
    expect(stepZoom(3, 'reset')).toBe(1);
  });
  it('stays at the ends', () => {
    expect(stepZoom(5, 'in')).toBe(5);
    expect(stepZoom(0.25, 'out')).toBe(0.25);
  });
  it('moves to the next step from an off-ladder factor', () => {
    expect(stepZoom(1.05, 'in')).toBe(1.1);
    expect(stepZoom(1.05, 'out')).toBe(1);
  });
  it('every step is reachable and the ladder is sorted', () => {
    let f = 0.25;
    const seen = [f];
    while (stepZoom(f, 'in') !== f) { f = stepZoom(f, 'in'); seen.push(f); }
    expect(seen).toEqual([...ZOOM_STEPS]);
  });
});

describe('zoomPercent', () => {
  it('rounds to whole percents', () => {
    expect(zoomPercent(1.1)).toBe(110);
    expect(zoomPercent(0.33)).toBe(33);
  });
});

describe('zoomActionForKey', () => {
  const k = (key: string, extra: object = {}) => ({ key, metaKey: true, ctrlKey: false, altKey: false, ...extra });
  it('maps the zoom keys', () => {
    expect(zoomActionForKey(k('='))).toBe('in');
    expect(zoomActionForKey(k('+'))).toBe('in');
    expect(zoomActionForKey(k('-'))).toBe('out');
    expect(zoomActionForKey(k('0'))).toBe('reset');
    expect(zoomActionForKey(k('=', { metaKey: false, ctrlKey: true }))).toBe('in');
  });
  it('ignores other keys, a missing modifier and Alt', () => {
    expect(zoomActionForKey(k('d'))).toBeNull();
    expect(zoomActionForKey(k('=', { metaKey: false }))).toBeNull();
    expect(zoomActionForKey(k('=', { altKey: true }))).toBeNull();
  });
});

describe('per-origin memory', () => {
  it('keys on the origin, not the path', () => {
    expect(zoomOriginOf('https://example.com/a?b=1#c')).toBe('https://example.com');
    expect(zoomOriginOf('about:blank')).toBeNull();
    expect(zoomOriginOf('nonsense')).toBeNull();
  });
  it('remembers a zoom for every page of the origin only', () => {
    const s = memoryStorage();
    saveZoomFor('https://example.com/a', 1.5, s);
    expect(loadZoomFor('https://example.com/other', s)).toBe(1.5);
    expect(loadZoomFor('https://other.com/', s)).toBe(1);
    expect(loadZoomFor('http://example.com/', s)).toBe(1);
  });
  it('removes the entry when the zoom goes back to 1', () => {
    const s = memoryStorage();
    saveZoomFor('https://example.com/', 1.5, s);
    saveZoomFor('https://example.com/', 1, s);
    expect(s.getItem(ZOOM_STORAGE_KEY)).toBe('{}');
    expect(loadZoomFor('https://example.com/', s)).toBe(1);
  });
  it('survives corrupt or throwing storage', () => {
    expect(loadZoomFor('https://example.com/', memoryStorage('not json'))).toBe(1);
    expect(loadZoomFor('https://example.com/', memoryStorage('[1]'))).toBe(1);
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadZoomFor('https://example.com/', throwing)).toBe(1);
    expect(() => saveZoomFor('https://example.com/', 2, throwing)).not.toThrow();
  });
  it('drops invalid stored values', () => {
    const s = memoryStorage(JSON.stringify({ 'https://a.com': 'big', 'https://b.com': 99 }));
    expect(loadZoomFor('https://a.com/', s)).toBe(1);
    expect(loadZoomFor('https://b.com/', s)).toBe(5);
  });
});

import { resolveZoomTarget } from './browser-zoom';

describe('resolveZoomTarget', () => {
  const panels = [
    { id: 'a', kind: 'browser', minimized: false },
    { id: 'b', kind: 'browser', minimized: true },
    { id: 'c', kind: 'browser', minimized: false, hidden: true },
    { id: 'd', kind: 'data', minimized: false },
  ];
  it('is the focused panel when it is an open, visible browser panel', () => {
    expect(resolveZoomTarget('a', panels)).toBe('a');
  });
  it('is null with no focus, or when the focused panel is minimized, hidden, gone or not a browser', () => {
    expect(resolveZoomTarget(null, panels)).toBeNull();
    for (const id of ['b', 'c', 'd', 'zzz']) expect(resolveZoomTarget(id, panels)).toBeNull();
  });
});

describe('zoomFromDrag', () => {
  it('snaps to the ladder the shortcuts use, one step per 14 px', async () => {
    const { zoomFromDrag } = await import('./browser-zoom');
    expect(zoomFromDrag(1, 0)).toBe(1);
    expect(zoomFromDrag(1, 14)).toBe(1.1);
    expect(zoomFromDrag(1, 29)).toBe(1.25);
    expect(zoomFromDrag(1, -14)).toBe(0.9);
    expect(ZOOM_STEPS).toContain(zoomFromDrag(1, 37));
  });
  it('stays inside the range Rust clamps to', async () => {
    const { zoomFromDrag, ZOOM_MAX, ZOOM_MIN } = await import('./browser-zoom');
    expect(zoomFromDrag(1, 10_000)).toBe(ZOOM_MAX);
    expect(zoomFromDrag(1, -10_000)).toBe(ZOOM_MIN);
    expect(zoomFromDrag(1.13, 0)).toBe(1.1);
  });
});
