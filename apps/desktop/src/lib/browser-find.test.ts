import { describe, expect, it } from 'vitest';
import { clampIndex, counterParts, findActionForKey, railTicks } from './browser-find';
import type { FindMatch } from './commands';

const key = (k: string, o: Partial<KeyboardEvent> = {}) =>
  ({ key: k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...o });
const match = (index: number, y: number): FindMatch => ({ index, y, snippet: { before: '', match: 'x', after: '' } });

describe('findActionForKey', () => {
  it('maps Cmd/Ctrl+F, +G and +Shift+G', () => {
    expect(findActionForKey(key('f'))).toBe('open');
    expect(findActionForKey(key('g'))).toBe('next');
    expect(findActionForKey(key('G', { shiftKey: true }))).toBe('prev');
    expect(findActionForKey(key('f', { metaKey: false, ctrlKey: true }))).toBe('open');
  });
  it('ignores a bare key, Alt and Shift+F', () => {
    expect(findActionForKey(key('f', { metaKey: false }))).toBeNull();
    expect(findActionForKey(key('f', { altKey: true }))).toBeNull();
    expect(findActionForKey(key('F', { shiftKey: true }))).toBeNull();
  });
});

describe('counterParts and clampIndex', () => {
  it('is 1-based, and 0 when there is no current match', () => {
    expect(counterParts(27, 2)).toEqual({ position: 3, total: 27 });
    expect(counterParts(27, -1)).toEqual({ position: 0, total: 27 });
    expect(counterParts(0, -1)).toEqual({ position: 0, total: 0 });
  });
  it('stops at the ends and starts from the right end with no current', () => {
    expect(clampIndex(0, -1, 5)).toBe(0);
    expect(clampIndex(4, 1, 5)).toBe(4);
    expect(clampIndex(2, 1, 5)).toBe(3);
    expect(clampIndex(-1, 1, 5)).toBe(0);
    expect(clampIndex(-1, -1, 5)).toBe(4);
    expect(clampIndex(-1, 1, 0)).toBe(-1);
  });
});

describe('railTicks', () => {
  it('puts a tick at y and marks the current one', () => {
    const ticks = railTicks([match(0, 0), match(1, 0.5), match(2, 1)], 1, 100);
    expect(ticks.map((t) => t.top)).toEqual([0, 50, 99]);
    expect(ticks.filter((t) => t.current).map((t) => t.index)).toEqual([1]);
  });
  it('merges matches on the same pixel and keeps the current one reachable', () => {
    const many = Array.from({ length: 300 }, (_, i) => match(i, 0.2 + i * 0.00001));
    const ticks = railTicks([...many, match(300, 0.9)], 150, 200);
    expect(ticks).toHaveLength(2);
    expect(ticks[0]).toMatchObject({ size: 300, current: true, index: 150 });
    expect(ticks[1]).toMatchObject({ size: 1, current: false, index: 300 });
  });
  it('survives a zero height', () => {
    expect(railTicks([match(0, 0.5)], 0, 0)).toHaveLength(1);
  });
});
