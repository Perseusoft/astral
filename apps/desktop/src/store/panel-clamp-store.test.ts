import { beforeEach, describe, expect, it } from 'vitest';
import { measuredCanvasSize } from '../lib/canvas-bounds';
import { dataStore } from './data';

const add = () => {
  dataStore.clear();
  dataStore.addRawData('articles', { articles: [{ uadp_type: 'uadp:post', id: 'o1', title: 'o1' }] });
  return dataStore.panels[0]!.id;
};

describe('panel clamp is reversible (store)', () => {
  beforeEach(() => dataStore.clear());

  it('restores the original rect after the canvas shrinks and grows back', () => {
    const id = add();
    dataStore.movePanel(id, 300, 20);
    dataStore.resizePanel(id, 700, 400);
    dataStore.clampToCanvas({ width: 500, height: 600 }, null);
    expect(dataStore.panels[0]).toMatchObject({ width: 500, x: 0, preClamp: { x: 300, y: 20, width: 700, height: 400 } });
    dataStore.clampToCanvas({ width: 1200, height: 800 }, { width: 500, height: 600 });
    const p = dataStore.panels[0]!;
    expect({ x: p.x, y: p.y, width: p.width, height: p.height }).toEqual({ x: 300, y: 20, width: 700, height: 400 });
    expect(p.preClamp).toBeUndefined();
  });

  it('a user resize after a clamp clears preClamp', () => {
    const id = add();
    dataStore.movePanel(id, 300, 20);
    dataStore.resizePanel(id, 700, 400);
    dataStore.clampToCanvas({ width: 500, height: 600 }, null);
    dataStore.resizePanel(id, 400, 300);
    expect(dataStore.panels[0]!.preClamp).toBeUndefined();
    dataStore.clampToCanvas({ width: 1200, height: 800 }, { width: 500, height: 600 });
    expect(dataStore.panels[0]).toMatchObject({ width: 400, height: 300 });
  });

  it('has no measured canvas outside a mounted layout, so nothing is clamped to a guess', () => {
    expect(measuredCanvasSize()).toBeNull();
  });
});
