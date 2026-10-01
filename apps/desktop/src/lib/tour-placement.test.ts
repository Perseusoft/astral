import { describe, expect, it } from 'vitest';
import { isTargetUsable, placeTourBubble, veilBoxes } from './tour-placement';

/**
 * The geometry, at the sizes that actually break it.
 *
 * 1250×800 is the desktop window the product is designed in; 320×568 is the
 * narrow floor the shell is tested at. Every case below is one of those two,
 * because "it looks right on my screen" is how a tour ends up with a bubble
 * half off the bottom edge on a phone-width window.
 */

const WIDE = { width: 1250, height: 800 };
const NARROW = { width: 320, height: 568 };
const BUBBLE = { width: 360, height: 180 };
/** A long step at 320px wide: the body wraps to several lines and a demo button
 *  and a 44px control row sit under it. */
const TALL_BUBBLE = { width: 296, height: 380 };

describe('deciding whether a target can be pointed at', () => {
  it('accepts a control with a box on screen', () => {
    expect(isTargetUsable({ x: 10, y: 10, width: 44, height: 44 }, WIDE)).toBe(true);
  });

  it('rejects a control that is not rendered (0×0)', () => {
    // A `<Show>` that is false, a collapsed sidebar, a chip for a selection that
    // does not exist. This is the common case and it is the one that silently
    // puts a spotlight on the top-left corner of the screen.
    expect(isTargetUsable({ x: 0, y: 0, width: 0, height: 0 }, WIDE)).toBe(false);
  });

  it('rejects a missing element', () => {
    expect(isTargetUsable(null, WIDE)).toBe(false);
  });

  it('rejects a panel dragged off the right edge', () => {
    expect(isTargetUsable({ x: 1300, y: 100, width: 420, height: 300 }, WIDE)).toBe(false);
  });

  it('rejects a control scrolled above the viewport', () => {
    expect(isTargetUsable({ x: 20, y: -80, width: 200, height: 40 }, WIDE)).toBe(false);
  });

  it('accepts a control only partly on screen — it can still be pointed at', () => {
    expect(isTargetUsable({ x: -20, y: 10, width: 200, height: 40 }, WIDE)).toBe(true);
  });
});

describe('placing the bubble', () => {
  it('puts it below the target when there is room', () => {
    const p = placeTourBubble({ x: 600, y: 40, width: 40, height: 28 }, BUBBLE, WIDE);
    expect(p.side).toBe('below');
    expect(p.y).toBe(40 + 28 + 12);
  });

  it('flips above a target near the bottom — the input bar', () => {
    const p = placeTourBubble({ x: 600, y: 740, width: 640, height: 44 }, BUBBLE, WIDE);
    expect(p.side).toBe('above');
    expect(p.y).toBe(740 - 12 - 180);
  });

  it('centres horizontally on the target', () => {
    const p = placeTourBubble({ x: 600, y: 40, width: 40, height: 28 }, BUBBLE, WIDE);
    expect(p.x).toBe(Math.round(600 + 20 - 180));
  });

  it('clamps into the right gutter instead of running off it', () => {
    // The help button lives in the top-right corner, which is exactly where a
    // centred 360px bubble would overflow.
    const p = placeTourBubble({ x: 1230, y: 8, width: 20, height: 24 }, BUBBLE, WIDE);
    expect(p.x).toBe(1250 - 12 - 360);
  });

  it('clamps into the left gutter too', () => {
    const p = placeTourBubble({ x: 4, y: 8, width: 28, height: 28 }, BUBBLE, WIDE);
    expect(p.x).toBe(12);
  });

  it('keeps a bubble wider than the viewport readable from its left edge', () => {
    const p = placeTourBubble({ x: 100, y: 8, width: 28, height: 28 }, BUBBLE, NARROW);
    expect(p.x).toBeLessThanOrEqual(12);
    expect(p.x).toBeGreaterThanOrEqual(0);
  });

  it('goes beside a tall panel rather than over the content it describes', () => {
    // The first-run panel: 400×576 at the left of a 1250×800 window. Neither band
    // fits, and there are 800 clear pixels to its right.
    const p = placeTourBubble({ x: 10, y: 50, width: 400, height: 576 }, BUBBLE, WIDE);
    expect(p.side).toBe('right');
    expect(p.x).toBe(10 + 400 + 12);
    expect(p.y).toBe(50);
  });

  it('goes to the left when the right is where the target already is', () => {
    const p = placeTourBubble({ x: 840, y: 50, width: 400, height: 576 }, BUBBLE, WIDE);
    expect(p.side).toBe('left');
    expect(p.x).toBe(840 - 12 - 360);
  });

  it('keeps a side-placed bubble inside the viewport on every edge', () => {
    for (const target of [
      { x: 10, y: 50, width: 400, height: 576 },
      { x: 10, y: 20, width: 400, height: 770 },
      { x: 840, y: 20, width: 400, height: 770 },
    ]) {
      const p = placeTourBubble(target, BUBBLE, WIDE);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x + BUBBLE.width).toBeLessThanOrEqual(WIDE.width);
      expect(p.y + BUBBLE.height).toBeLessThanOrEqual(WIDE.height);
    }
  });

  it('overlaps rather than falling off the screen when neither band fits', () => {
    // 320×568 with a panel header at y=200: 332px below the target and 200px
    // above it, and a 380px bubble fits in neither. Overlapping is the only
    // option left, and the ring still says where to look.
    const p = placeTourBubble({ x: 20, y: 200, width: 280, height: 120 }, TALL_BUBBLE, NARROW);
    expect(p.side).toBe('over');
    expect(p.y).toBeGreaterThanOrEqual(12);
    expect(p.y + TALL_BUBBLE.height).toBeLessThanOrEqual(NARROW.height);
  });

  it('centres itself when a step has no target at all', () => {
    const p = placeTourBubble(null, BUBBLE, WIDE);
    expect(p.side).toBe('over');
    expect(p.x).toBe(Math.round(625 - 180));
    expect(p.y).toBe(Math.round(400 - 90));
  });
});

describe('the veil', () => {
  it('covers everything but the target', () => {
    const target = { x: 100, y: 100, width: 200, height: 50 };
    const boxes = veilBoxes(target, WIDE);
    const covered = (x: number, y: number) =>
      boxes.some((b) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height);
    expect(covered(10, 10)).toBe(true);
    expect(covered(640, 400)).toBe(true);
    // The middle of the target is the hole.
    expect(covered(200, 120)).toBe(false);
  });

  it('covers the whole screen when there is no target', () => {
    const boxes = veilBoxes(null, WIDE);
    expect(boxes).toEqual([{ x: 0, y: 0, width: 1250, height: 800 }]);
  });

  it('emits no zero-area boxes for a target in the corner', () => {
    for (const box of veilBoxes({ x: 0, y: 0, width: 40, height: 40 }, WIDE)) {
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
    }
  });

  it('never reaches outside the viewport', () => {
    for (const box of veilBoxes({ x: 1200, y: 760, width: 100, height: 100 }, WIDE)) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(WIDE.width);
      expect(box.y + box.height).toBeLessThanOrEqual(WIDE.height);
    }
  });
});
