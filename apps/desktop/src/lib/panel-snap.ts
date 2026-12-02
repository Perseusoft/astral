/**
 * Snap layouts: what a snapped panel remembers, and the geometry that follows
 * from it (#164).
 *
 * `panel-arrangement.ts` answers "where is the left half of this canvas?" for a
 * fixed 50/50 split. This file keeps the split as data. A panel snapped to a
 * slot carries `{kind, slot, ratio}`, where `ratio` is where the vertical
 * (`x`) and horizontal (`y`) dividers sit, as a fraction of the usable region.
 * Two panels snapped on either side of a divider share that number, so moving
 * the divider is one write and the rectangles are recomputed from it:
 *
 *   • there is never a gap larger than `GAP` or an overlap, because both sides
 *     are `slotRect`s of the same fraction;
 *   • a window resize recomputes every rectangle from the ratio, so the layout
 *     scales instead of drifting;
 *   • persisting the layout is persisting the ratio, not a pile of pixels.
 *
 * Everything is a pure function of its arguments (no DOM, no store), so the
 * awkward cases are asserted in `panel-snap.test.ts`.
 */

import {
  SNAP_FRACTIONS,
  slotRect,
  arrangementRegion,
  type Fraction,
  type SnapTarget,
} from './panel-arrangement';
import { GAP, MIN_COLUMN_WIDTH, MIN_ROW_HEIGHT, type Rect, type Size } from './panel-layout';

/* ── The persisted shape ─────────────────────────────────────────────────── */

export type SnapKind = 'half' | 'quarter' | 'full';
export type SnapSlot =
  | 'fill'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export interface SnapRatio {
  /** Where the vertical divider sits, 0..1 of the region width. */
  x: number;
  /** Where the horizontal divider sits, 0..1 of the region height. */
  y: number;
}

export interface PanelSnap {
  kind: SnapKind;
  slot: SnapSlot;
  ratio: SnapRatio;
}

/** The size a panel had before it was snapped, to give back when it leaves. */
export interface PreSnapSize {
  width: number;
  height: number;
}

export const DEFAULT_RATIO: SnapRatio = { x: 0.5, y: 0.5 };

const KIND_OF: Readonly<Record<SnapSlot, SnapKind>> = {
  fill: 'full',
  left: 'half',
  right: 'half',
  top: 'half',
  bottom: 'half',
  'top-left': 'quarter',
  'top-right': 'quarter',
  'bottom-left': 'quarter',
  'bottom-right': 'quarter',
};

/** The slot a snap target maps to, or `null` for targets that are not slots (thirds). */
export function slotOf(target: SnapTarget): SnapSlot | null {
  return target in KIND_OF ? (target as SnapSlot) : null;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Read a persisted snap back, dropping anything malformed instead of trusting it. */
export function parsePanelSnap(raw: unknown): PanelSnap | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { slot?: unknown; ratio?: { x?: unknown; y?: unknown } };
  if (typeof r.slot !== 'string' || !(r.slot in KIND_OF)) return null;
  const slot = r.slot as SnapSlot;
  const x = finite(r.ratio?.x) ? Math.min(0.95, Math.max(0.05, r.ratio.x)) : 0.5;
  const y = finite(r.ratio?.y) ? Math.min(0.95, Math.max(0.05, r.ratio.y)) : 0.5;
  return { kind: KIND_OF[slot], slot, ratio: { x, y } };
}

/* ── Slot → rectangle ────────────────────────────────────────────────────── */

const hasLeft = (s: SnapSlot) => s === 'left' || s === 'top-left' || s === 'bottom-left';
const hasRight = (s: SnapSlot) => s === 'right' || s === 'top-right' || s === 'bottom-right';
const hasTop = (s: SnapSlot) => s === 'top' || s === 'top-left' || s === 'top-right';
const hasBottom = (s: SnapSlot) => s === 'bottom' || s === 'bottom-left' || s === 'bottom-right';

/** Does this slot touch the vertical divider (it is a left or right side)? */
export const usesX = (s: SnapSlot): boolean => hasLeft(s) || hasRight(s);
/** Does this slot touch the horizontal divider (it is a top or bottom side)? */
export const usesY = (s: SnapSlot): boolean => hasTop(s) || hasBottom(s);

/** The slot as a fraction of the region, for these divider positions. */
export function slotFraction(slot: SnapSlot, ratio: SnapRatio): Fraction {
  const base = SNAP_FRACTIONS[slot as SnapTarget];
  let { fx, fy, fw, fh } = base;
  if (hasLeft(slot)) {
    fx = 0;
    fw = ratio.x;
  } else if (hasRight(slot)) {
    fx = ratio.x;
    fw = 1 - ratio.x;
  }
  if (hasTop(slot)) {
    fy = 0;
    fh = ratio.y;
  } else if (hasBottom(slot)) {
    fy = ratio.y;
    fh = 1 - ratio.y;
  }
  return { fx, fy, fw, fh };
}

/** Where a snap lands, in canvas coordinates. At 0.5/0.5 it equals `snapRect`. */
export function snapLayoutRect(snap: Pick<PanelSnap, 'slot' | 'ratio'>, canvas: Size): Rect {
  return slotRect(slotFraction(snap.slot, snap.ratio), arrangementRegion(canvas));
}

/* ── Divider limits ──────────────────────────────────────────────────────── */

export type Axis = 'x' | 'y';

export interface Minimums {
  /** The narrowest either side of a vertical divider may get. */
  width: number;
  /** The shortest either side of a horizontal divider may get. */
  height: number;
}

export const DEFAULT_MINIMUMS: Minimums = { width: MIN_COLUMN_WIDTH, height: MIN_ROW_HEIGHT };

/**
 * Keep a divider where both sides stay at least `min` px.
 *
 * The side sizes are `ratio * (extent + GAP) - GAP` and the complement, the
 * arithmetic of `slotRect`. If the region is too small for two minimums at all,
 * the divider goes back to the middle: there is no right answer, and the
 * symmetric one is the least surprising.
 */
export function clampRatio(axis: Axis, ratio: number, canvas: Size, mins: Minimums = DEFAULT_MINIMUMS): number {
  const region = arrangementRegion(canvas);
  const extent = axis === 'x' ? region.width : region.height;
  const min = axis === 'x' ? mins.width : mins.height;
  const unit = extent + GAP;
  const lo = (min + GAP) / unit;
  const hi = 1 - lo;
  if (lo > hi) return 0.5;
  return Math.min(hi, Math.max(lo, ratio));
}

/** The divider ratio for a pointer at `point` (canvas coordinates) on this axis. */
export function ratioFromPointer(axis: Axis, point: number, canvas: Size, mins: Minimums = DEFAULT_MINIMUMS): number {
  const region = arrangementRegion(canvas);
  const start = axis === 'x' ? region.x : region.y;
  const extent = axis === 'x' ? region.width : region.height;
  // The pointer is at the middle of the gap between the two panels.
  const raw = (point - start + GAP / 2) / (extent + GAP);
  return clampRatio(axis, raw, canvas, mins);
}

/* ── Groups: the panels a divider moves ──────────────────────────────────── */

export interface SnappedPanel {
  id: string;
  snap?: PanelSnap | null;
  x: number;
  y: number;
  width: number;
  height: number;
  hidden?: boolean;
  minimized?: boolean;
}

const live = (p: SnappedPanel): p is SnappedPanel & { snap: PanelSnap } => !!p.snap && !p.hidden && !p.minimized;

/**
 * The ratio a panel snapping to `slot` should adopt: the divider positions the
 * panels already snapped on that axis agree on, else the middle. This is what
 * makes a third panel snapped later join the existing group at its divider
 * instead of starting its own.
 */
export function ratioForNewSnap(slot: SnapSlot, others: readonly SnappedPanel[]): SnapRatio {
  const ratio = { ...DEFAULT_RATIO };
  const mates = others.filter(live);
  if (usesX(slot)) {
    const m = mates.find((p) => usesX(p.snap.slot));
    if (m) ratio.x = m.snap.ratio.x;
  }
  if (usesY(slot)) {
    const m = mates.find((p) => usesY(p.snap.slot));
    if (m) ratio.y = m.snap.ratio.y;
  }
  return ratio;
}

/** New geometry for every snapped panel whose rectangle differs from where it is. */
export function layoutSnapped(panels: readonly SnappedPanel[], canvas: Size): Array<{ id: string; rect: Rect }> {
  const out: Array<{ id: string; rect: Rect }> = [];
  for (const p of panels) {
    if (!live(p)) continue;
    const rect = snapLayoutRect(p.snap, canvas);
    if (rect.x !== p.x || rect.y !== p.y || rect.width !== p.width || rect.height !== p.height) {
      out.push({ id: p.id, rect });
    }
  }
  return out;
}

/**
 * Move a divider: every snapped panel that touches this axis gets the new
 * ratio. Both neighbours change in the same write, so there is no frame in
 * which one has moved and the other has not.
 */
export function withDivider(
  panels: readonly SnappedPanel[],
  axis: Axis,
  ratio: number,
): Array<{ id: string; snap: PanelSnap }> {
  const out: Array<{ id: string; snap: PanelSnap }> = [];
  for (const p of panels) {
    if (!live(p)) continue;
    if (!(axis === 'x' ? usesX(p.snap.slot) : usesY(p.snap.slot))) continue;
    out.push({ id: p.id, snap: { ...p.snap, ratio: { ...p.snap.ratio, [axis]: ratio } } });
  }
  return out;
}

export interface DividerHandle {
  axis: Axis;
  /** The strip to grab, in canvas coordinates: the gap between the two sides. */
  rect: Rect;
}

/**
 * The dividers worth drawing a handle for: those with a panel on both sides.
 * A lone snapped panel has nothing to trade space with.
 */
export function dividerHandles(panels: readonly SnappedPanel[], canvas: Size): DividerHandle[] {
  const snapped = panels.filter(live);
  const handles: DividerHandle[] = [];
  const region = arrangementRegion(canvas);

  const build = (axis: Axis, before: (s: SnapSlot) => boolean, after: (s: SnapSlot) => boolean) => {
    const a = snapped.filter((p) => before(p.snap.slot));
    const b = snapped.filter((p) => after(p.snap.slot));
    if (!a.length || !b.length) return;
    const members = [...a, ...b];
    const ratio = a[0]!.snap.ratio[axis];
    if (axis === 'x') {
      const gapX = region.x + Math.round(ratio * (region.width + GAP)) - GAP;
      const top = Math.min(...members.map((p) => p.y));
      const bottom = Math.max(...members.map((p) => p.y + p.height));
      handles.push({ axis, rect: { x: gapX, y: top, width: GAP, height: bottom - top } });
    } else {
      const gapY = region.y + Math.round(ratio * (region.height + GAP)) - GAP;
      const left = Math.min(...members.map((p) => p.x));
      const right = Math.max(...members.map((p) => p.x + p.width));
      handles.push({ axis, rect: { x: left, y: gapY, width: right - left, height: GAP } });
    }
  };
  build('x', hasLeft, hasRight);
  build('y', hasTop, hasBottom);
  return handles;
}

/* ── Leaving a slot ──────────────────────────────────────────────────────── */

/**
 * The box a snapped panel takes when it is pulled out of its slot: its
 * pre-snap size, placed so the pointer keeps the same relative grip on the
 * header (grab a panel at 3/4 of its width and it comes out held at 3/4 of
 * the old width), and kept on the canvas.
 */
export function unsnapGeometry(
  pointer: { x: number; y: number },
  current: Rect,
  pre: PreSnapSize,
  canvas: Size,
): Rect {
  const grab = current.width > 0 ? (pointer.x - current.x) / current.width : 0.5;
  const width = Math.min(pre.width, canvas.width);
  const height = Math.min(pre.height, canvas.height);
  const x = Math.min(Math.max(pointer.x - grab * width, 0), Math.max(0, canvas.width - width));
  const y = Math.min(Math.max(current.y, 0), Math.max(0, canvas.height - height));
  return { x, y, width, height };
}

/* ── Keyboard ────────────────────────────────────────────────────────────── */

export type SnapShortcut = { snap: SnapSlot } | { restore: true };

/**
 * Ctrl+Alt (Ctrl+Option on macOS) with an arrow or U/I/J/K:
 *
 *   ←  left half      →  right half     ↑  fill the canvas     ↓  restore
 *   U  top-left   I  top-right   J  bottom-left   K  bottom-right
 *
 * `code`, not `key`: Option+U types a dead accent on macOS, so `key` is not
 * "u". Cmd and Shift mean something else and are refused.
 */
export function snapShortcut(
  e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>,
): SnapShortcut | null {
  if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey) return null;
  switch (e.code) {
    case 'ArrowLeft': return { snap: 'left' };
    case 'ArrowRight': return { snap: 'right' };
    case 'ArrowUp': return { snap: 'fill' };
    case 'ArrowDown': return { restore: true };
    case 'KeyU': return { snap: 'top-left' };
    case 'KeyI': return { snap: 'top-right' };
    case 'KeyJ': return { snap: 'bottom-left' };
    case 'KeyK': return { snap: 'bottom-right' };
    default: return null;
  }
}
