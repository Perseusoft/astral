import { describe, expect, it } from 'vitest';
import { clampPanels, PANEL_MIN, reclampPanels } from './panel-clamp';

const panel = (o: Partial<Parameters<typeof clampPanels>[0][number]> = {}) => ({
  id: 'p', x: 10, y: 10, width: 600, height: 400, ...o,
});

describe('clampPanels', () => {
  it('leaves a panel that fits alone', () => {
    expect(clampPanels([panel()], { width: 1000, height: 700 })).toEqual([]);
  });

  it('shrinks a panel wider than the canvas, then moves it in', () => {
    const [m] = clampPanels([panel({ x: 300, width: 600 })], { width: 500, height: 700 });
    expect(m.rect).toMatchObject({ width: 500, x: 0 });
  });

  it('moves a panel back in without resizing when it only overhangs', () => {
    const [m] = clampPanels([panel({ x: 400, width: 500 })], { width: 800, height: 700 });
    expect(m.rect).toMatchObject({ width: 500, x: 300 });
  });

  it('never shrinks below the minimum size', () => {
    const [m] = clampPanels([panel()], { width: 200, height: 100 });
    expect(m.rect).toEqual({ x: 0, y: 0, width: PANEL_MIN.width, height: PANEL_MIN.height });
  });

  it('makes a persisted layout larger than the canvas fit', () => {
    const moves = clampPanels(
      [panel({ id: 'a', x: 900, y: 600 }), panel({ id: 'b', x: 0, y: 0, width: 1400, height: 900 })],
      { width: 800, height: 500 },
    );
    expect(moves.find((m) => m.id === 'a')!.rect).toEqual({ x: 200, y: 100, width: 600, height: 400 });
    expect(moves.find((m) => m.id === 'b')!.rect).toEqual({ x: 0, y: 0, width: 800, height: 500 });
  });

  it('makes a maximized panel follow the canvas both ways', () => {
    const max = panel({ x: 0, y: 0, width: 1000, height: 700 });
    expect(clampPanels([max], { width: 700, height: 500 }, { width: 1000, height: 700 })[0].rect)
      .toEqual({ x: 0, y: 0, width: 700, height: 500 });
    expect(clampPanels([max], { width: 1200, height: 800 }, { width: 1000, height: 700 })[0].rect)
      .toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  });

  it('does not grow an ordinary panel when the canvas grows', () => {
    expect(clampPanels([panel()], { width: 1600, height: 900 }, { width: 1000, height: 700 })).toEqual([]);
  });

  it('skips snapped panels', () => {
    const snapped = panel({ width: 2000, snap: { slot: 'left' } as never });
    expect(clampPanels([snapped], { width: 800, height: 600 })).toEqual([]);
  });
});

describe('reclampPanels', () => {
  const big = { width: 1200, height: 800 };
  const small = { width: 500, height: 600 };

  it('keeps the intended rect on the first clamp and restores it when the canvas grows back', () => {
    const original = { x: 300, y: 20, width: 700, height: 400 };
    const [shrunk] = reclampPanels([panel(original)], small);
    expect(shrunk.rect.width).toBe(500);
    expect(shrunk.preClamp).toEqual(original);
    const [back] = reclampPanels([{ ...panel(), ...shrunk.rect, preClamp: shrunk.preClamp }], big);
    expect(back.rect).toEqual(original);
    expect(back.preClamp).toBeNull();
  });

  it('keeps the first intended rect through several clamps', () => {
    const original = { x: 300, y: 20, width: 700, height: 400 };
    const [a] = reclampPanels([panel(original)], small);
    const [b] = reclampPanels([{ ...panel(), ...a.rect, preClamp: a.preClamp }], { width: 400, height: 600 });
    expect(b.preClamp).toEqual(original);
  });

  it('does nothing for a panel that fits and has no preClamp', () => {
    expect(reclampPanels([panel()], big)).toEqual([]);
  });

  it('lets a maximized panel follow the canvas without a preClamp', () => {
    const [m] = reclampPanels([panel({ x: 0, y: 0, width: 1200, height: 800 })], small, big);
    expect(m.rect).toEqual({ x: 0, y: 0, width: 500, height: 600 });
    expect(m.preClamp).toBeNull();
  });
});
