/**
 * The Mini TV's arithmetic, including the case that ate a whole viewport.
 *
 * `panel-layout.ts` carries the history: a placement loop whose bound was
 * `innerHeight - 180` while the panels asking to be placed were 686 tall, so
 * the loop body never ran and every tall panel went straight to a cascade. The
 * defect class is "a bound computed from a size nobody checked against the
 * space available", and for a floating frame it takes a specific and worse
 * form — the close button ends up off screen, and the user cannot stop the
 * sound.
 *
 * So the first block below is that case, with real numbers, asserted twice: the
 * frame is clamped inside the canvas, and the arithmetic that would have been
 * produced by clamping position before size is written out so a future
 * reordering fails here with the number in the message.
 */

import { describe, expect, it } from 'vitest';
import {
  MINITV_ASPECT,
  MINITV_CHROME_HEIGHT,
  MINITV_CORNERS,
  MINITV_FULL_CHROME_MIN_WIDTH,
  MINITV_MIN_HEIGHT,
  MINITV_MIN_WIDTH,
  MINITV_PRESET_WIDTHS,
  MINITV_SNAP_RADIUS,
  presentationFor,
  clampToCanvas,
  cornerRect,
  defaultGeometry,
  fitFrame,
  isUsableFrame,
  maxFrameWidth,
  nearestCorner,
  presetSize,
  resizeFrom,
  restoreGeometry,
  settle,
  videoBandHeight,
  type MiniTvCorner,
} from './minitv-geometry';
import { EDGE, MINIMIZED_HEIGHT, MIN_COLUMN_WIDTH, usableRegion } from './panel-layout';
import {
  MINITV_CONTROL_BAR_HEIGHT,
  MINITV_GRIP_SIZE,
  MINITV_RESERVED_TOP,
} from './minitv-player-contract';

/** The window from the recorded demo in `panel-layout.ts`'s module doc. */
const DEMO_CANVAS = { width: 1226, height: 656 };
/** A window short enough that the large preset does not fit it vertically. */
const SHORT_CANVAS = { width: 960, height: 300 };

describe('clampToCanvas — the off-by-a-viewport case', () => {
  it('keeps a too-tall frame inside a short canvas', () => {
    // region = {x:10, y:10, w:940, h:280}
    const region = usableRegion(SHORT_CANVAS);
    expect(region).toEqual({ x: 10, y: 10, width: 940, height: 280 });

    // The large preset, restored from a session on a taller window.
    const clamped = clampToCanvas({ x: 10, y: 10, width: 720, height: 405 }, SHORT_CANVAS);

    expect(clamped.height).toBe(280);
    expect(clamped.y).toBe(10);
    expect(clamped.y + clamped.height).toBe(region.y + region.height);
  });

  it('does not produce the negative y that clamping position first would', () => {
    // Written out so the regression is legible rather than inferred. Clamping
    // position against the UNCLAMPED height gives:
    //     maxY = 10 + 280 − 405 = −115
    // which puts the frame's top edge, and therefore its close button, 115px
    // above the canvas — and the canvas itself starts ~80px down the window.
    const wrongMaxY = usableRegion(SHORT_CANVAS).y + usableRegion(SHORT_CANVAS).height - 405;
    expect(wrongMaxY).toBe(-115);

    const clamped = clampToCanvas({ x: 10, y: 10, width: 720, height: 405 }, SHORT_CANVAS);
    expect(clamped.y).toBeGreaterThanOrEqual(usableRegion(SHORT_CANVAS).y);
  });

  it('never leaves any edge outside the usable region, on any canvas tried', () => {
    const canvases = [
      DEMO_CANVAS,
      SHORT_CANVAS,
      { width: 1546, height: 836 },
      { width: 900, height: 600 },
      { width: 400, height: 240 },
      // Smaller than the frame's own minimum in both axes. The frame is allowed
      // to go below its minimum here; it is not allowed to go outside.
      { width: 200, height: 120 },
    ];
    const rects = [
      { x: -500, y: -500, width: 320, height: 180 },
      { x: 99999, y: 99999, width: 720, height: 405 },
      { x: 0, y: 0, width: 4000, height: 3000 },
    ];
    for (const canvas of canvases) {
      const region = usableRegion(canvas);
      for (const rect of rects) {
        const out = clampToCanvas(rect, canvas);
        const where = `${rect.width}×${rect.height} at (${rect.x},${rect.y}) on ${canvas.width}×${canvas.height}`;
        expect(out.x, where).toBeGreaterThanOrEqual(region.x);
        expect(out.y, where).toBeGreaterThanOrEqual(region.y);
        expect(out.x + out.width, where).toBeLessThanOrEqual(region.x + region.width);
        expect(out.y + out.height, where).toBeLessThanOrEqual(region.y + region.height);
      }
    }
  });

  it('is idempotent', () => {
    const once = clampToCanvas({ x: 4000, y: -20, width: 900, height: 500 }, DEMO_CANVAS);
    expect(clampToCanvas(once, DEMO_CANVAS)).toEqual(once);
  });
});

describe('the sizes, and the claim that the smallest one is usable', () => {
  it('is 16:9 at every preset on a canvas that can hold it', () => {
    for (const [name, width] of Object.entries(MINITV_PRESET_WIDTHS)) {
      const size = presetSize(name as 'small', DEMO_CANVAS);
      expect(size.width, name).toBe(width);
      expect(size.height, name).toBe(Math.round(width / MINITV_ASPECT));
    }
  });

  it('leaves at least half the smallest frame uncovered by the two chrome strips', () => {
    // The claim MINITV_MIN_WIDTH is built on. Both strips are MINIMIZED_HEIGHT
    // tall — the window's at the top, the player's at the bottom — so the
    // arithmetic is `height − 2 × 36`.
    expect(MINITV_CHROME_HEIGHT).toBe(MINIMIZED_HEIGHT);

    const small = presetSize('small', DEMO_CANVAS);
    expect(small).toEqual({ width: 320, height: 180 });
    expect(videoBandHeight(small)).toBe(108);
    expect(videoBandHeight(small)).toBeGreaterThanOrEqual(small.height / 2);
    expect(isUsableFrame(small)).toBe(true);
  });

  it('holds at the free-resize floor exactly, which is what sets it', () => {
    const floor = { width: MINITV_MIN_WIDTH, height: MINITV_MIN_HEIGHT };
    expect(floor).toEqual({ width: 256, height: 144 });
    expect(videoBandHeight(floor)).toBe(72);
    expect(videoBandHeight(floor)).toBe(floor.height / 2);
    expect(isUsableFrame(floor)).toBe(true);

    // One pixel under and the claim stops being true, which is the definition
    // of a floor rather than a preference.
    expect(isUsableFrame({ width: 255, height: 143 })).toBe(false);
  });

  it('asks for compact controls below the itemised full-chrome width', () => {
    expect(MINITV_FULL_CHROME_MIN_WIDTH).toBe(468);
    expect(presentationFor(MINITV_PRESET_WIDTHS.small)).toBe('compact');
    expect(presentationFor(MINITV_PRESET_WIDTHS.medium)).toBe('full');
    expect(presentationFor(MINITV_PRESET_WIDTHS.large)).toBe('full');
    expect(presentationFor(467)).toBe('compact');
    expect(presentationFor(468)).toBe('full');
  });

  it('asks for no controls at all once the canvas has squeezed it under the floor', () => {
    // `bare` is the player's third presentation and this is the only way to
    // reach it: a canvas so small that `clampToCanvas` has taken the frame
    // below its own minimum. Even the compact bar would be clipped there, and a
    // clipped control bar is invisible until pressed.
    expect(presentationFor(MINITV_MIN_WIDTH)).toBe('compact');
    expect(presentationFor(MINITV_MIN_WIDTH - 1)).toBe('bare');

    const tiny = { width: 200, height: 120 };
    const squeezed = clampToCanvas({ x: 0, y: 0, width: 320, height: 180 }, tiny);
    expect(isUsableFrame(squeezed)).toBe(false);
    expect(presentationFor(squeezed.width)).toBe('bare');
  });

  it('leaves a readable canvas beside the largest preset on the demo window', () => {
    // The justification written into MINITV_PRESET_WIDTHS, asserted.
    expect(DEMO_CANVAS.width - MINITV_PRESET_WIDTHS.large).toBeGreaterThan(MIN_COLUMN_WIDTH);
  });

  it('shrinks a preset that cannot fit vertically, keeping the aspect', () => {
    // SHORT_CANVAS region is 280 tall, so the widest 16:9 frame is
    // floor(280 × 16/9) = 497.
    expect(maxFrameWidth(SHORT_CANVAS)).toBe(497);
    const large = presetSize('large', SHORT_CANVAS);
    expect(large.width).toBe(497);
    expect(large.height).toBe(Math.round(497 / MINITV_ASPECT));
    expect(large.height).toBeLessThanOrEqual(280);
  });

  it('concedes the minimum rather than the canvas on a canvas smaller than it', () => {
    const tiny = { width: 200, height: 120 };
    const region = usableRegion(tiny);
    const fitted = fitFrame(320, tiny);
    // `fitFrame` floors at the minimum...
    expect(fitted.width).toBe(MINITV_MIN_WIDTH);
    // ...and the clamp is what then puts it inside the canvas, below that
    // minimum, because a frame wider than the canvas hides its own close
    // button. Same trade `panel-layout.ts`'s `fitCell` makes.
    const placed = clampToCanvas({ x: 0, y: 0, ...fitted }, tiny);
    expect(placed.width).toBe(region.width);
    expect(placed.width).toBeLessThan(MINITV_MIN_WIDTH);
    expect(isUsableFrame(placed)).toBe(false);
  });
});

describe('corners', () => {
  it('insets by EDGE, the same as every panel', () => {
    const size = presetSize('medium', DEMO_CANVAS);
    const region = usableRegion(DEMO_CANVAS);

    expect(cornerRect('top-left', size, DEMO_CANVAS)).toMatchObject({ x: EDGE, y: EDGE });

    const br = cornerRect('bottom-right', size, DEMO_CANVAS);
    expect(br.x + br.width).toBe(region.x + region.width);
    expect(br.y + br.height).toBe(region.y + region.height);
    // 1226 − 10 − 480 = 736 ; 656 − 10 − 270 = 376
    expect(br).toMatchObject({ x: 736, y: 376, width: 480, height: 270 });
  });

  it('puts all four corners inside the canvas on every canvas tried', () => {
    for (const canvas of [DEMO_CANVAS, SHORT_CANVAS, { width: 320, height: 200 }]) {
      const region = usableRegion(canvas);
      for (const corner of MINITV_CORNERS) {
        const rect = cornerRect(corner, presetSize('large', canvas), canvas);
        expect(rect.x, corner).toBeGreaterThanOrEqual(region.x);
        expect(rect.y, corner).toBeGreaterThanOrEqual(region.y);
        expect(rect.x + rect.width, corner).toBeLessThanOrEqual(region.x + region.width);
        expect(rect.y + rect.height, corner).toBeLessThanOrEqual(region.y + region.height);
      }
    }
  });

  it('recognises a release near a corner, and only near one', () => {
    const size = presetSize('small', DEMO_CANVAS);
    const target = cornerRect('bottom-right', size, DEMO_CANVAS);

    // Dead on.
    expect(nearestCorner({ ...target }, DEMO_CANVAS)).toBe('bottom-right');
    // Inside the radius on both axes.
    expect(
      nearestCorner({ ...target, x: target.x - 40, y: target.y - 60 }, DEMO_CANVAS),
    ).toBe('bottom-right');
    // Exactly at the radius — inclusive, because a boundary that rejects is a
    // gesture that works at 71px and not at 72 for no reason anyone can feel.
    expect(
      nearestCorner({ ...target, x: target.x - MINITV_SNAP_RADIUS }, DEMO_CANVAS),
    ).toBe('bottom-right');
    // One pixel past it.
    expect(
      nearestCorner({ ...target, x: target.x - MINITV_SNAP_RADIUS - 1 }, DEMO_CANVAS),
    ).toBeNull();
    // The middle of the canvas is not a corner attempt.
    expect(nearestCorner({ x: 400, y: 250, ...size }, DEMO_CANVAS)).toBeNull();
  });

  it('is Chebyshev, so flush-to-one-edge-and-far-along-the-other still counts', () => {
    // The gesture this is for: the frame is hard against the right edge and
    // 60px up from the bottom. A radial measure calls that 60px away on the
    // diagonal; the user means the bottom-right corner.
    const size = presetSize('small', DEMO_CANVAS);
    const target = cornerRect('bottom-right', size, DEMO_CANVAS);
    expect(nearestCorner({ ...target, y: target.y - 60 }, DEMO_CANVAS)).toBe('bottom-right');
  });

  it('settles to the corner it hit and free-floats when it hit none', () => {
    const size = presetSize('small', DEMO_CANVAS);
    const target = cornerRect('top-left', size, DEMO_CANVAS);

    const snapped = settle({ ...target, x: target.x + 30, y: target.y + 30 }, DEMO_CANVAS);
    expect(snapped.corner).toBe('top-left');
    expect(snapped.rect).toMatchObject({ x: target.x, y: target.y });

    const free = settle({ x: 500, y: 300, ...size }, DEMO_CANVAS);
    expect(free.corner).toBeNull();
    expect(free.rect).toMatchObject({ x: 500, y: 300 });
  });
});

describe('resizing', () => {
  it('anchors the opposite corner', () => {
    const start = { x: 300, y: 200, width: 480, height: 270 };

    // Grab the bottom-right and pull it out: the top-left stays put.
    const bigger = resizeFrom('bottom-right', start, 120, DEMO_CANVAS);
    expect(bigger).toMatchObject({ x: 300, y: 200, width: 600 });
    expect(bigger.height).toBe(Math.round(600 / MINITV_ASPECT));

    // Grab the top-left and pull it out (leftwards is negative dx): the
    // bottom-right stays put.
    const fromTopLeft = resizeFrom('top-left', start, -120, DEMO_CANVAS);
    expect(fromTopLeft.width).toBe(600);
    expect(fromTopLeft.x + fromTopLeft.width).toBe(start.x + start.width);
    expect(fromTopLeft.y + fromTopLeft.height).toBe(start.y + start.height);
  });

  it('stays 16:9 through the whole gesture', () => {
    const start = { x: 200, y: 120, width: 480, height: 270 };
    for (let dx = -600; dx <= 600; dx += 37) {
      const out = resizeFrom('bottom-right', start, dx, DEMO_CANVAS);
      // Within a pixel: height is a rounded division.
      expect(Math.abs(out.width / out.height - MINITV_ASPECT), `dx=${dx}`).toBeLessThan(0.02);
    }
  });

  it('does not compound its own clamps when the pointer comes back', () => {
    // The reason `resizeFrom` takes the rect at pointerdown rather than the
    // live one: drag far past the minimum, come back to zero, and the frame has
    // to be exactly what it was.
    const start = { x: 300, y: 200, width: 480, height: 270 };
    resizeFrom('bottom-right', start, -5000, DEMO_CANVAS);
    expect(resizeFrom('bottom-right', start, 0, DEMO_CANVAS)).toMatchObject({
      x: 300,
      y: 200,
      width: 480,
      height: 270,
    });
  });

  it('refuses to go below the minimum', () => {
    const start = { x: 300, y: 200, width: 480, height: 270 };
    const out = resizeFrom('bottom-right', start, -5000, DEMO_CANVAS);
    expect(out.width).toBe(MINITV_MIN_WIDTH);
    expect(out.height).toBe(MINITV_MIN_HEIGHT);
  });
});

describe('restoring a remembered geometry', () => {
  it('defaults to the bottom right at the medium preset', () => {
    const geometry = defaultGeometry(DEMO_CANVAS);
    expect(geometry.corner).toBe('bottom-right');
    expect(geometry.preset).toBe('medium');
    expect(geometry).toMatchObject(
      cornerRect('bottom-right', presetSize('medium', DEMO_CANVAS), DEMO_CANVAS),
    );
  });

  it('prefers a remembered corner over remembered coordinates', () => {
    // Recorded on a 2560×1400 screen, restored on a 1226×656 canvas. The
    // coordinates are now off the edge; the corner still means what it meant.
    const restored = restoreGeometry(
      { x: 1980, y: 1080, width: 480, height: 270, corner: 'bottom-right', preset: 'medium' },
      DEMO_CANVAS,
    );
    expect(restored.corner).toBe('bottom-right');
    expect(restored).toMatchObject(cornerRect('bottom-right', { width: 480, height: 270 }, DEMO_CANVAS));
  });

  it('clamps a free-floating remembered position instead of trusting it', () => {
    const restored = restoreGeometry(
      { x: 1980, y: 1080, width: 480, height: 270, corner: null, preset: null },
      DEMO_CANVAS,
    );
    expect(restored.corner).toBeNull();
    const region = usableRegion(DEMO_CANVAS);
    expect(restored.x + restored.width).toBeLessThanOrEqual(region.x + region.width);
    expect(restored.y + restored.height).toBeLessThanOrEqual(region.y + region.height);
  });

  it('falls back to the default for anything it cannot read', () => {
    const fallback = defaultGeometry(DEMO_CANVAS);
    for (const junk of [null, undefined, 'bottom-right', 42, [], { corner: 'middle' }]) {
      const restored = restoreGeometry(junk, DEMO_CANVAS);
      // A junk object with no usable width still gets the default size and a
      // real position; a junk primitive gets the whole default.
      expect(restored.width, JSON.stringify(junk)).toBeGreaterThanOrEqual(MINITV_MIN_WIDTH);
      expect(Number.isFinite(restored.x), JSON.stringify(junk)).toBe(true);
      expect(Number.isFinite(restored.y), JSON.stringify(junk)).toBe(true);
      if (junk === null || junk === undefined || typeof junk !== 'object') {
        expect(restored).toEqual(fallback);
      }
    }
  });

  it('survives NaN and Infinity, which JSON.parse will hand over', () => {
    const restored = restoreGeometry(
      { x: Number.NaN, y: Number.POSITIVE_INFINITY, width: Number.NaN, corner: null },
      DEMO_CANVAS,
    );
    expect(Number.isFinite(restored.x)).toBe(true);
    expect(Number.isFinite(restored.y)).toBe(true);
    expect(Number.isFinite(restored.width)).toBe(true);
    expect(Number.isFinite(restored.height)).toBe(true);
  });
});

describe('the shared layout contract', () => {
  it('redeclares nothing panel-layout.ts owns', () => {
    // The Mini TV's inset is EDGE and its chrome strip is MINIMIZED_HEIGHT, by
    // import rather than by coincidence. If either value changes in
    // `panel-layout.ts` — which the iOS app and the Rust mobile core assert
    // against — the Mini TV moves with it instead of drifting away from it.
    expect(cornerRect('top-left', { width: 320, height: 180 }, DEMO_CANVAS).x).toBe(EDGE);
    expect(MINITV_CHROME_HEIGHT).toBe(MINIMIZED_HEIGHT);
  });

  it('keeps the two reservations the player has to honour consistent', () => {
    // Both strips are one `MINIMIZED_HEIGHT`, and the grips are small enough
    // that a control bar only has to move one button to clear them. If any of
    // the three drifts, the `MINITV_MIN_WIDTH` arithmetic stops being true and
    // the smallest preset stops being a usable PiP substitute.
    expect(MINITV_RESERVED_TOP).toBe(MINITV_CONTROL_BAR_HEIGHT);
    expect(MINITV_GRIP_SIZE).toBeLessThan(MINITV_CONTROL_BAR_HEIGHT);
    // 320 − 2 × 12 = 296 of bar left at the smallest preset, against the
    // compact set's 200.
    expect(MINITV_PRESET_WIDTHS.small - 2 * MINITV_GRIP_SIZE).toBeGreaterThanOrEqual(200);
  });

  it('exposes exactly four corners, in a stable order', () => {
    const expected: MiniTvCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
    expect([...MINITV_CORNERS]).toEqual(expected);
  });
});
