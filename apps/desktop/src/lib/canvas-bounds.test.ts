import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasOrigin, canvasSize } from './canvas-bounds';

/**
 * How big the layout thinks the canvas is.
 *
 * It used to be `window.innerWidth - 310`, and the number was wrong in both
 * directions: too small when the chat sidebar was closed (a third of the canvas
 * left unused for nothing), too large when the user had dragged the sidebar wider
 * than its 320px default, and silent about the Workspace sidebar on the left.
 * Measuring the element the panels are actually positioned inside answers all
 * three at once, so these tests pin that it measures when it can and only guesses
 * when there is nothing to measure.
 */

/** A `document` with one `.astral-canvas` of the given size, at the given offset. */
function stubCanvasElement(width: number, height: number, left = 0, top = 0) {
  vi.stubGlobal('document', {
    querySelector: (selector: string) =>
      selector === '.astral-canvas'
        ? { getBoundingClientRect: () => ({ width, height, left, top }) }
        : null,
  });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('canvas size', () => {
  it('measures the element the panels live in, whatever the sidebars are doing', () => {
    vi.stubGlobal('window', { innerWidth: 1546, innerHeight: 836 });
    // The chat sidebar closed: the canvas really is this wide, and the old guess
    // would have thrown 310px of it away.
    stubCanvasElement(1546, 692);

    expect(canvasSize()).toEqual({ width: 1546, height: 692 });
  });

  it('rounds the fractional box a layout engine hands back', () => {
    vi.stubGlobal('window', { innerWidth: 1546, innerHeight: 836 });
    stubCanvasElement(1225.6, 691.4);

    expect(canvasSize()).toEqual({ width: 1226, height: 691 });
  });

  it('falls back to the viewport when the canvas is not mounted yet', () => {
    vi.stubGlobal('window', { innerWidth: 1546, innerHeight: 836 });
    vi.stubGlobal('document', { querySelector: () => null });

    // 320 for the chat sidebar at its default, 180 for the topbar and input bar.
    expect(canvasSize()).toEqual({ width: 1226, height: 656 });
  });

  it('ignores a canvas that has not been laid out — a zero box is not a measurement', () => {
    vi.stubGlobal('window', { innerWidth: 1546, innerHeight: 836 });
    stubCanvasElement(0, 0);

    expect(canvasSize()).toEqual({ width: 1226, height: 656 });
  });

  it('never reports a canvas too small to put a panel in', () => {
    vi.stubGlobal('window', { innerWidth: 360, innerHeight: 300 });
    vi.stubGlobal('document', { querySelector: () => null });

    expect(canvasSize()).toEqual({ width: 320, height: 320 });
  });
});

/**
 * Where the canvas is, as opposed to how big it is.
 *
 * Everything that compares a pointer against a panel needs this subtraction:
 * a MouseEvent is in client coordinates and panel `x`/`y` are relative to
 * `.astral-canvas`. Getting it wrong does not throw — it makes edge snapping
 * trigger in the wrong place, by exactly the width of whatever sidebar is open.
 */
describe('canvas origin', () => {
  it('is the canvas element\'s own offset, so the Workspace sidebar is accounted for', () => {
    vi.stubGlobal('window', { innerWidth: 1546, innerHeight: 836 });
    // Workspace sidebar open on the left, topbar above.
    stubCanvasElement(986, 656, 240, 56);

    expect(canvasOrigin()).toEqual({ x: 240, y: 56 });
  });

  it('rounds, like the size does', () => {
    vi.stubGlobal('window', { innerWidth: 1546, innerHeight: 836 });
    stubCanvasElement(986, 656, 239.6, 56.4);

    expect(canvasOrigin()).toEqual({ x: 240, y: 56 });
  });

  it('is the identity when there is no canvas, rather than a guess', () => {
    // A guessed offset would shift every snap zone by whatever the guess was
    // wrong by. Passing the caller's numbers through unchanged is the only
    // answer that cannot be subtly wrong.
    vi.stubGlobal('document', { querySelector: () => null });
    expect(canvasOrigin()).toEqual({ x: 0, y: 0 });
  });
});
