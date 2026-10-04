import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataStore } from './data';
import { overlaps, type Rect } from '../lib/panel-layout';

/**
 * Where a turn's panels land when a turn produces more than one.
 *
 * The v0.1.5 report, with a video attached: one question, two services answered,
 * and the two panels arrived on top of each other. He dragged one aside by hand
 * before he could film the thing the demo was about. One sentence producing
 * several services at once is the product's entire argument, and it looked like a
 * mistake.
 *
 * `findEmptySlot` placed each panel as if it were the only one, at a size decided
 * before it knew what else was coming. These tests fix the rule that came out of
 * it: **panels from one turn never overlap each other on a canvas that can hold
 * them**, and the store is told how many are coming so it can size them to fit.
 *
 * His window was 1546×836. With no `document` to measure, the store falls back to
 * the viewport minus the chat sidebar and the two bars — 1226×656, his canvas.
 */

const HIS_WINDOW = { innerWidth: 1546, innerHeight: 836 };
const HIS_CANVAS = { width: 1226, height: 656 };

beforeEach(() => {
  vi.stubGlobal('window', { ...HIS_WINDOW });
  dataStore.clear();
  dataStore.endArrival();
});
afterEach(() => { vi.unstubAllGlobals(); });

/** The shape a service answers with — one list under one envelope key. */
const answer = (key: string, n: number) => ({
  [key]: Array.from({ length: n }, (_, i) => ({ uadp_type: 'uadp:post', id: `o${i}`, title: `o${i}` })),
});

const boxOf = (p: { x: number; y: number; width: number; height: number }): Rect =>
  ({ x: p.x, y: p.y, width: p.width, height: p.height });

function anyOverlap(boxes: readonly Rect[]): boolean {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i]!, boxes[j]!)) return true;
    }
  }
  return false;
}

const visibleBoxes = () => dataStore.panels.filter(p => !p.hidden).map(boxOf);

describe('one question, two services', () => {
  it('puts both panels on the canvas without either covering the other', () => {
    dataStore.beginArrival(2);
    dataStore.addRawData('herald', answer('articles', 3));
    dataStore.addRawData('stream', answer('videos', 4));
    dataStore.endArrival();

    expect(dataStore.panels).toHaveLength(2);
    expect(anyOverlap(visibleBoxes())).toBe(false);
  });

  it('lays them side by side, sized to their share of the canvas', () => {
    dataStore.beginArrival(2);
    dataStore.addRawData('herald', answer('articles', 3));
    dataStore.addRawData('stream', answer('videos', 4));
    dataStore.endArrival();

    const [a, b] = dataStore.panels;
    expect(a!.y).toBe(b!.y);
    expect(b!.x).toBeGreaterThan(a!.x + a!.width);
    // 595 each: half the canvas less the gap, not the width one panel would have
    // taken on its own.
    expect(a!.width).toBe(595);
    expect(b!.width).toBe(595);
  });

  it('keeps both panels inside the canvas', () => {
    dataStore.beginArrival(2);
    dataStore.addRawData('herald', answer('articles', 3));
    dataStore.addRawData('stream', answer('videos', 4));
    dataStore.endArrival();

    for (const p of dataStore.panels) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x + p.width).toBeLessThanOrEqual(HIS_CANVAS.width);
      expect(p.y + p.height).toBeLessThanOrEqual(HIS_CANVAS.height);
    }
  });
});

describe('three services', () => {
  it('gives each one a column of its own', () => {
    dataStore.beginArrival(3);
    dataStore.addRawData('herald', answer('articles', 3));
    dataStore.addRawData('stream', answer('videos', 4));
    dataStore.addRawData('lyra', answer('tracks', 5));
    dataStore.endArrival();

    expect(dataStore.panels).toHaveLength(3);
    expect(anyOverlap(visibleBoxes())).toBe(false);
    expect(new Set(dataStore.panels.map(p => p.y)).size).toBe(1);
  });
});

describe('a turn whose count is wrong in the safe direction', () => {
  it('does not overlap when a service reuses a panel instead of creating one', () => {
    // Two answers announced; the first one's service already has a panel, which
    // `addRawData` reuses and un-hides onto the canvas. The cell the plan had
    // reserved for it is now occupied — handing that cell to the second service
    // would recreate the overlap, so it is passed over.
    dataStore.addRawData('astral', answer('items', 1));
    const existing = dataStore.panels[0]!;
    dataStore.hidePanel(existing.id);

    dataStore.beginArrival(2);
    dataStore.addRawData('astral', answer('items', 2));
    dataStore.addRawData('herald', answer('articles', 2));
    dataStore.endArrival();

    expect(dataStore.panels).toHaveLength(2);
    expect(dataStore.panels[0]!.hidden).toBe(false);
    expect(anyOverlap(visibleBoxes())).toBe(false);
  });

  it('leaves a panel the user had arranged exactly where it was', () => {
    dataStore.addRawData('astral', answer('items', 1));
    const id = dataStore.panels[0]!.id;
    dataStore.movePanel(id, 40, 30);
    const before = boxOf(dataStore.panels[0]!);

    dataStore.beginArrival(2);
    dataStore.addRawData('herald', answer('articles', 2));
    dataStore.addRawData('stream', answer('videos', 2));
    dataStore.endArrival();

    expect(boxOf(dataStore.panels.find(p => p.id === id)!)).toEqual(before);
  });
});

describe('after the turn is over', () => {
  it('does not hand a leftover cell to a panel the user opens later', () => {
    dataStore.beginArrival(2);
    dataStore.addRawData('herald', answer('articles', 2));
    dataStore.endArrival();

    dataStore.addRawData('stream', answer('videos', 2));

    // Placed on its own merits: its own requested width (480 at this window),
    // beside the first panel rather than in the cell that turn never used.
    const later = dataStore.panels[1]!;
    expect(later.width).toBe(480);
    expect(anyOverlap(visibleBoxes())).toBe(false);
  });

  it('still keeps two separate turns from overlapping', () => {
    dataStore.addRawData('herald', answer('articles', 2));
    dataStore.addRawData('stream', answer('videos', 2));

    expect(dataStore.panels).toHaveLength(2);
    expect(anyOverlap(visibleBoxes())).toBe(false);
  });

  it('overlaps with an offset when a later question has nowhere left to go', () => {
    // Three questions asked one at a time, 480px per panel: 1492px of panel on a
    // 1226px canvas. Something has to overlap, because the one thing a later
    // panel may not do is resize the two the user already has — he may have put
    // them where they are. So the third is offset from the frontmost panel,
    // inside the canvas, with what it covers still visible behind it.
    dataStore.addRawData('herald', answer('articles', 2));
    dataStore.addRawData('stream', answer('videos', 2));
    dataStore.addRawData('lyra', answer('tracks', 2));

    const [, second, third] = dataStore.panels;
    expect(third!.x).toBeGreaterThan(second!.x);
    expect(third!.y).toBeGreaterThan(second!.y);
    expect(third!.x + third!.width).toBeLessThanOrEqual(HIS_CANVAS.width);
    expect(third!.y + third!.height).toBeLessThanOrEqual(HIS_CANVAS.height);
  });

  it('tiles all three when they arrive from one question instead', () => {
    // The same three services, asked for in one sentence, do fit — because the
    // layout is allowed to size them together.
    dataStore.beginArrival(3);
    dataStore.addRawData('herald', answer('articles', 2));
    dataStore.addRawData('stream', answer('videos', 2));
    dataStore.addRawData('lyra', answer('tracks', 2));
    dataStore.endArrival();

    expect(anyOverlap(visibleBoxes())).toBe(false);
  });
});

describe('a panel the user closed to the sidebar', () => {
  it('stops reserving space on a canvas the user sees as empty', () => {
    dataStore.addRawData('stream', answer('videos', 2));
    const firstBox = boxOf(dataStore.panels[0]!);
    dataStore.hidePanel(dataStore.panels[0]!.id);

    dataStore.addRawData('herald', answer('articles', 2));

    // The new panel takes the top-left corner the hidden one is parked in,
    // instead of being pushed around an obstacle that is not drawn.
    const fresh = dataStore.panels.find(p => p.serviceId === 'herald')!;
    expect(fresh.x).toBe(firstBox.x);
    expect(fresh.y).toBe(firstBox.y);
  });
});
