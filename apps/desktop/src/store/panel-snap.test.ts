import { beforeEach, describe, expect, it } from 'vitest';
import { GAP } from '../lib/panel-layout';
import { dataStore, persistablePanels } from './data';

const WIDE = { width: 1226, height: 656 };
const SMALL = { width: 800, height: 700 };
const ids = () => dataStore.panels.map((p) => p.id);
const get = (id: string) => dataStore.panels.find((p) => p.id === id)!;

beforeEach(() => {
  dataStore.clear();
  dataStore.spawnBrowserPanel('https://a.test/', { id: 'a' });
  dataStore.spawnBrowserPanel('https://b.test/', { id: 'b' });
  dataStore.spawnBrowserPanel('https://c.test/', { id: 'c' });
});

describe('snap slots in the store', () => {
  it('snapping remembers the size it had and puts the panel in its slot', () => {
    const before = { width: get('a').width, height: get('a').height };
    expect(dataStore.snapPanel('a', 'left', WIDE)).toBe(true);
    expect(get('a').snap).toMatchObject({ kind: 'half', slot: 'left' });
    expect(get('a').preSnap).toEqual(before);
    // Snapping again to another slot keeps the original size, not the slot's.
    dataStore.snapPanel('a', 'right', WIDE);
    expect(get('a').preSnap).toEqual(before);
  });

  it('dragging the shared divider resizes both neighbours with no gap or overlap', () => {
    dataStore.snapPanel('a', 'left', WIDE);
    dataStore.snapPanel('b', 'right', WIDE);
    dataStore.setSnapDivider('x', 0.4, WIDE);
    const a = get('a');
    const b = get('b');
    expect(a.snap!.ratio.x).toBe(0.4);
    expect(b.snap!.ratio.x).toBe(0.4);
    expect(b.x - (a.x + a.width)).toBe(GAP);
    expect(get('c').snap).toBeUndefined();
  });

  it('a panel snapped later joins the divider the group already has', () => {
    dataStore.snapPanel('a', 'left', WIDE);
    dataStore.setSnapDivider('x', 0.4, WIDE);
    dataStore.snapPanel('b', 'top-right', WIDE);
    expect(get('b').snap!.ratio.x).toBe(0.4);
  });

  it('leaving the slot unlinks the panel; the others keep their divider', () => {
    dataStore.snapPanel('a', 'left', WIDE);
    dataStore.snapPanel('b', 'right', WIDE);
    dataStore.clearSnap('a');
    expect(get('a').snap).toBeUndefined();
    expect(get('a').preSnap).toBeUndefined();
    dataStore.setSnapDivider('x', 0.35, WIDE);
    expect(get('a').width).not.toBe(Math.round(0.35 * (WIDE.width - 20 + GAP)) - GAP);
    expect(get('b').snap!.ratio.x).toBe(0.35);
  });

  it('a window resize recomputes snapped panels from the ratio and leaves the rest alone', () => {
    dataStore.snapPanel('a', 'left', WIDE);
    dataStore.snapPanel('b', 'right', WIDE);
    dataStore.setSnapDivider('x', 0.4, WIDE);
    const c = { ...get('c') };
    dataStore.relayoutSnapped(SMALL);
    expect(get('b').x + get('b').width).toBe(SMALL.width - 10);
    expect(get('b').x - (get('a').x + get('a').width)).toBe(GAP);
    expect(get('a').width).toBe(Math.round(0.4 * (SMALL.width - 20 + GAP)) - GAP);
    expect(get('c').x).toBe(c.x);
    expect(get('c').width).toBe(c.width);
  });

  it('the snap survives a save and restore; a corrupt one is dropped', () => {
    dataStore.snapPanel('a', 'top-left', WIDE);
    dataStore.setSnapDivider('y', 0.51, WIDE);
    const saved = JSON.parse(JSON.stringify(persistablePanels(dataStore.panels)));
    dataStore.clear();
    dataStore.restorePanels(saved);
    expect(get('a').snap).toMatchObject({ kind: 'quarter', slot: 'top-left', ratio: { y: 0.51 } });
    expect(get('a').preSnap).toBeDefined();

    const broken = JSON.parse(JSON.stringify(saved));
    broken[0].snap = { slot: 'nope' };
    dataStore.clear();
    dataStore.restorePanels(broken);
    expect(ids().length).toBe(3);
    expect(get('a').snap).toBeUndefined();
    expect(get('a').preSnap).toBeUndefined();
  });
});
