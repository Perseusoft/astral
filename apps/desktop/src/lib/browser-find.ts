/**
 * Find in page (#156): the pure parts. The store (`store/browser-find.ts`)
 * talks to Rust; the components only render what this and the store give them.
 */

import type { FindMatch } from './commands';

export type FindAction = 'open' | 'next' | 'prev';

/** Cmd/Ctrl+F (open), Cmd/Ctrl+G (next), Shift+Cmd/Ctrl+G (previous). No Alt. */
export function findActionForKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): FindAction | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === 'f' && !e.shiftKey) return 'open';
  if (k === 'g') return e.shiftKey ? 'prev' : 'next';
  return null;
}

export function isFindAction(v: unknown): v is FindAction {
  return v === 'open' || v === 'next' || v === 'prev';
}

/** "3 of 27" parts: the 1-based position (0 when none) and the total. */
export function counterParts(count: number, current: number): { position: number; total: number } {
  return { position: count > 0 && current >= 0 ? current + 1 : 0, total: count };
}

/** The index reached by moving `delta` from `current`, staying inside the list. */
export function clampIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  return Math.min(count - 1, Math.max(0, (current < 0 ? (delta > 0 ? -1 : count) : current) + delta));
}

export interface RailTick {
  /** Position from the top of the rail, in px. */
  top: number;
  /** The match a click goes to: the current one if it is merged in, else the first. */
  index: number;
  /** How many matches share this tick. */
  size: number;
  current: boolean;
}

/**
 * One tick per rail pixel: matches whose `y` falls on the same pixel merge, so
 * hundreds of matches stay a readable map. The tick of the current match is
 * always `current`, and a click on it goes to that match.
 */
export function railTicks(matches: readonly FindMatch[], current: number, heightPx: number): RailTick[] {
  const h = Math.max(1, Math.floor(heightPx));
  const byPixel = new Map<number, RailTick>();
  for (const m of matches) {
    const top = Math.min(h - 1, Math.max(0, Math.floor(m.y * h)));
    const isCurrent = m.index === current;
    const tick = byPixel.get(top);
    if (!tick) {
      byPixel.set(top, { top, index: m.index, size: 1, current: isCurrent });
    } else {
      tick.size += 1;
      if (isCurrent) {
        tick.current = true;
        tick.index = m.index;
      }
    }
  }
  return [...byPixel.values()].sort((a, b) => a.top - b.top);
}
