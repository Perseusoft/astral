import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataStore } from './data';
import {
  activeArrangement,
  canUndoLayout,
  clearLayoutUndo,
  forgetArrangement,
  freeArrangementSlots,
} from './arrangement';
import { applyArrangement, snapPanelTo, undoLayout } from '../lib/arrange-actions';
import { planArrangement } from '../lib/panel-arrangement';
import { overlaps, type Rect } from '../lib/panel-layout';

/**
 * What happens when a canvas the user arranged by hand meets a turn that was
 * not expecting it.
 *
 * `panel-arrival.test.ts` fixes the rule for a canvas nobody has spoken about:
 * an arrival never moves an existing panel, prefers a free band, and covers
 * older panels only when no band is roomy enough. This file is about the case
 * that rule was not written for — the user *has* said how the canvas is divided —
 * and asserts the three answers that follow from it:
 *
 *   • While an explicit arrangement has empty slots, arrivals go in them.
 *   • When it has none, it stops having a say and the old rules resume.
 *   • Touching a panel by hand revokes it, because the shape on screen is then
 *     no longer the shape that was picked.
 *
 * Same window as the arrival tests — 1546×836, a 1226×656 canvas — so the two
 * files are talking about the same pixels.
 */

const HIS_WINDOW = { innerWidth: 1546, innerHeight: 836 };
const CANVAS = { width: 1226, height: 656 };

beforeEach(() => {
  vi.stubGlobal('window', { ...HIS_WINDOW });
  dataStore.clear();
  dataStore.endArrival();
  forgetArrangement();
  clearLayoutUndo();
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetArrangement();
  clearLayoutUndo();
});

const answer = (key: string, n: number) => ({
  [key]: Array.from({ length: n }, (_, i) => ({ uadp_type: 'uadp:post', id: `o${i}`, title: `o${i}` })),
});

const boxOf = (p: { x: number; y: number; width: number; height: number }): Rect =>
  ({ x: p.x, y: p.y, width: p.width, height: p.height });

const visibleBoxes = () => dataStore.panels.filter((p) => !p.hidden).map(boxOf);

function anyOverlap(boxes: readonly Rect[]): boolean {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i]!, boxes[j]!)) return true;
    }
  }
  return false;
}

/** Deliver one service's answer, as a turn of one. */
function deliver(service: string, key = 'articles', n = 3) {
  dataStore.addRawData(service, answer(key, n));
}

const QUADRANTS = planArrangement('quadrants', CANVAS);

describe('applying an arrangement', () => {
  it('puts the panel whose menu was used in the first cell', () => {
    deliver('herald');
    deliver('stream', 'videos', 4);
    const lead = dataStore.panels[1]!.id;

    expect(applyArrangement(lead, 'quadrants')).toBe(true);
    const placed = dataStore.panels.find((p) => p.id === lead)!;
    expect(boxOf(placed)).toEqual(QUADRANTS.cells[0]);
  });

  it('is the arrangement in force afterwards, despite every move revoking one', () => {
    deliver('herald');
    applyArrangement(dataStore.panels[0]!.id, 'two-up');
    // The ordering in `arrange-actions` — move, then record — is exactly what
    // this asserts. Record first and `movePanel` would wipe it.
    expect(activeArrangement()?.id).toBe('two-up');
  });

  it('refuses an arrangement the canvas cannot honour, and changes nothing', () => {
    vi.stubGlobal('window', { innerWidth: 1020, innerHeight: 820 });
    deliver('herald');
    const before = visibleBoxes();
    // 1020 − 320 of chat = 700 of canvas. Half of it is 332, under the floor.
    expect(applyArrangement(dataStore.panels[0]!.id, 'two-up')).toBe(false);
    expect(visibleBoxes()).toEqual(before);
    expect(activeArrangement()).toBeNull();
  });

  it('leaves panels past the last slot where they are', () => {
    deliver('a');
    deliver('b');
    deliver('c');
    // Slots are filled lead-first, then front-to-back by z-order — so a two-up
    // from a's menu places a and c, and b, the middle of the stack, is the one
    // left alone. An arrangement is a statement about the panels it names.
    const [a, b, c] = dataStore.panels;
    const before = boxOf(b!);
    applyArrangement(a!.id, 'two-up');
    const after = (id: string) => boxOf(dataStore.panels.find((p) => p.id === id)!);
    expect(after(b!.id)).toEqual(before);
    expect(after(a!.id)).toEqual(planArrangement('two-up', CANVAS).cells[0]);
    expect(after(c!.id)).toEqual(planArrangement('two-up', CANVAS).cells[1]);
  });
});

describe('an arrival onto an arrangement the user chose', () => {
  it('takes the empty slots, in order', () => {
    deliver('herald');
    deliver('stream', 'videos', 4);
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');

    dataStore.beginArrival(2);
    deliver('market', 'products', 5);
    deliver('inbox', 'emails', 2);
    dataStore.endArrival();

    const fresh = dataStore.panels.slice(2).map(boxOf);
    expect(fresh).toEqual([QUADRANTS.cells[2], QUADRANTS.cells[3]]);
    expect(anyOverlap(visibleBoxes())).toBe(false);
  });

  it('takes one slot for a turn of one', () => {
    deliver('herald');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');

    dataStore.beginArrival(1); // a count of one is not a plan — `placePanel` decides
    deliver('stream', 'videos', 4);
    dataStore.endArrival();

    expect(boxOf(dataStore.panels[1]!)).toEqual(QUADRANTS.cells[1]);
  });

  it('stops having a say once the slots cannot take the whole turn', () => {
    // Four panels in a four-cell arrangement: nothing free.
    deliver('a');
    deliver('b');
    deliver('c');
    deliver('d');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    expect(freeArrangementSlots(CANVAS, dataStore.panels)).toEqual([]);

    dataStore.beginArrival(2);
    deliver('e');
    deliver('f');
    dataStore.endArrival();

    // Back to `planArrival`: the two new panels tile the canvas side by side at
    // 595 each, as they would on a canvas nobody had arranged.
    const fresh = dataStore.panels.slice(4);
    expect(fresh.map((p) => p.width)).toEqual([595, 595]);
    expect(fresh[0]!.y).toBe(fresh[1]!.y);
  });

  it('will not split a turn between the arrangement and a tiling', () => {
    // Three panels in quadrants leaves one slot; a turn of two needs two.
    deliver('a');
    deliver('b');
    deliver('c');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    expect(freeArrangementSlots(CANVAS, dataStore.panels)).toHaveLength(1);

    dataStore.beginArrival(2);
    deliver('d');
    deliver('e');
    dataStore.endArrival();

    const fresh = dataStore.panels.slice(3).map(boxOf);
    // Neither of them is the leftover quadrant: a turn is laid out as a unit.
    expect(fresh).not.toContainEqual(QUADRANTS.cells[3]);
    expect(anyOverlap(fresh)).toBe(false);
  });

  it('does not apply at all when no arrangement was chosen', () => {
    deliver('a');
    expect(freeArrangementSlots(CANVAS, dataStore.panels)).toEqual([]);
  });
});

describe('revoking an arrangement', () => {
  it('a hand-move revokes it', () => {
    deliver('a');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    dataStore.movePanel(dataStore.panels[0]!.id, 40, 40);
    expect(activeArrangement()).toBeNull();
  });

  it('a hand-resize revokes it', () => {
    deliver('a');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    dataStore.resizePanel(dataStore.panels[0]!.id, 500, 400);
    expect(activeArrangement()).toBeNull();
  });

  it('and then arrivals go back to the inferred rules', () => {
    deliver('a');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    dataStore.movePanel(dataStore.panels[0]!.id, 40, 40);

    dataStore.beginArrival(1);
    deliver('b');
    dataStore.endArrival();

    expect(boxOf(dataStore.panels[1]!)).not.toEqual(QUADRANTS.cells[1]);
  });

  it('a refresh of an existing panel does NOT revoke it', () => {
    // A service answering again is not the user rearranging anything, and
    // `addRawData`'s reuse branch writes position directly rather than through
    // `movePanel` for exactly that reason. If that ever changes, an arrangement
    // would silently evaporate on the next refresh.
    deliver('herald');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    deliver('herald', 'articles', 5);
    expect(activeArrangement()?.id).toBe('quadrants');
  });
});

describe('undo', () => {
  it('puts back the geometry an arrangement overwrote', () => {
    deliver('a');
    deliver('b');
    const before = visibleBoxes();
    expect(canUndoLayout()).toBe(false);

    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    expect(canUndoLayout()).toBe(true);
    expect(visibleBoxes()).not.toEqual(before);

    expect(undoLayout()).toBe(true);
    expect(visibleBoxes()).toEqual(before);
  });

  it('puts back the arrangement that was in force before, not the one undone', () => {
    deliver('a');
    deliver('b');
    applyArrangement(dataStore.panels[0]!.id, 'two-up');
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    expect(activeArrangement()?.id).toBe('quadrants');
    undoLayout();
    expect(activeArrangement()?.id).toBe('two-up');
  });

  it('is one level: it cannot be pressed twice', () => {
    deliver('a');
    const before = visibleBoxes();
    applyArrangement(dataStore.panels[0]!.id, 'quadrants');
    expect(undoLayout()).toBe(true);
    expect(undoLayout()).toBe(false);
    expect(visibleBoxes()).toEqual(before);
  });

  it('covers a snap as well as an arrangement', () => {
    deliver('a');
    const before = visibleBoxes();
    expect(snapPanelTo(dataStore.panels[0]!.id, 'left')).toBe(true);
    expect(boxOf(dataStore.panels[0]!)).toEqual(planArrangement('two-up', CANVAS).cells[0]);
    undoLayout();
    expect(visibleBoxes()).toEqual(before);
  });

  it('skips panels that have since been closed rather than failing', () => {
    deliver('a');
    deliver('b');
    applyArrangement(dataStore.panels[0]!.id, 'two-up');
    const survivor = dataStore.panels[0]!.id;
    dataStore.closePanel(dataStore.panels[1]!.id);
    expect(undoLayout()).toBe(true);
    expect(dataStore.panels.map((p) => p.id)).toEqual([survivor]);
  });
});

describe('a snap is not an arrangement', () => {
  it('sending one panel to the left half does not claim the canvas is divided', () => {
    // The user said where *this* panel goes. Treating that as "the canvas is
    // two-up now" would start putting later answers in the right half, which
    // they never asked for.
    deliver('a');
    snapPanelTo(dataStore.panels[0]!.id, 'left');
    expect(activeArrangement()).toBeNull();
  });

  it('refuses a target the canvas is too narrow for', () => {
    vi.stubGlobal('window', { innerWidth: 1020, innerHeight: 820 });
    deliver('a');
    const before = visibleBoxes();
    expect(snapPanelTo(dataStore.panels[0]!.id, 'left')).toBe(false);
    expect(visibleBoxes()).toEqual(before);
  });
});
