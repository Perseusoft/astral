import { describe, expect, it } from 'vitest';
import { DETACH_MIN_TRAVEL_PX, DETACH_OUTSIDE_MARGIN_PX, releasedOutside } from './panel-detach';

const viewport = { width: 1200, height: 800 };
const far = DETACH_MIN_TRAVEL_PX + 100;

describe('releasedOutside', () => {
  it('detaches when released clearly past the right edge after a real drag', () => {
    expect(releasedOutside({ x: 1200 + 40, y: 300, viewport, travelled: far })).toBe(true);
  });

  it('detaches past any of the four edges', () => {
    expect(releasedOutside({ x: -40, y: 300, viewport, travelled: far })).toBe(true);
    expect(releasedOutside({ x: 600, y: -40, viewport, travelled: far })).toBe(true);
    expect(releasedOutside({ x: 600, y: 800 + 40, viewport, travelled: far })).toBe(true);
  });

  it('does not detach when released inside the window', () => {
    expect(releasedOutside({ x: 600, y: 400, viewport, travelled: far })).toBe(false);
    expect(releasedOutside({ x: 1199, y: 799, viewport, travelled: far })).toBe(false);
  });

  it('does not detach for a release on the last pixels past the edge (inside the margin)', () => {
    expect(releasedOutside({ x: 1200 + DETACH_OUTSIDE_MARGIN_PX, y: 300, viewport, travelled: far })).toBe(false);
    expect(releasedOutside({ x: -DETACH_OUTSIDE_MARGIN_PX, y: 300, viewport, travelled: far })).toBe(false);
    expect(releasedOutside({ x: 1200 + DETACH_OUTSIDE_MARGIN_PX + 1, y: 300, viewport, travelled: far })).toBe(true);
  });

  it('does not detach when the pointer barely moved, even outside', () => {
    expect(releasedOutside({ x: 1300, y: 300, viewport, travelled: DETACH_MIN_TRAVEL_PX - 1 })).toBe(false);
    expect(releasedOutside({ x: 1300, y: 300, viewport, travelled: DETACH_MIN_TRAVEL_PX })).toBe(true);
  });

  it('refuses non-finite input', () => {
    expect(releasedOutside({ x: Number.NaN, y: 300, viewport, travelled: far })).toBe(false);
    expect(releasedOutside({ x: 1300, y: 300, viewport: { width: 0, height: Number.NaN }, travelled: far })).toBe(false);
  });
});
