/**
 * Panel header budget (#163): which badges stay as they are, which shrink to
 * an icon, and which move into the `⋯` overflow menu at a given width.
 *
 * Pure on purpose. The header measures itself once per resize (a
 * ResizeObserver, never per frame) and feeds the width here; the same width
 * always gives the same plan, so it can be tested without a layout engine.
 *
 * ## Priority
 *
 * From last to hide to first: close/minimize, title/URL, the "shared with AI"
 * indicator, errors, profile, adapter (source), memory. The first
 * item to give way is the first in {@link HIDE_ORDER}.
 *
 * Settings is not an item: it is the `⋯` menu itself (site actions, and the
 * developer items with Developer mode on), which is the overflow target and so
 * is the one control that can never leave.
 *
 * Two phases, in that order:
 *  1. Compact: text becomes an icon with a tooltip, least important first.
 *  2. Overflow: the least important items leave the header for the menu.
 *
 * The AI indicator is a privacy cue: it can compact to an icon but it is never
 * offered for overflow, whatever the width.
 */

export type HeaderItemId = 'memory' | 'source' | 'profile' | 'errors' | 'ai';

/** First to give way first. `ai` is last and only ever compacts. */
export const HIDE_ORDER: readonly HeaderItemId[] = ['memory', 'source', 'profile', 'errors', 'ai'];

/** Items that may never leave the header. */
const PINNED: ReadonlySet<HeaderItemId> = new Set(['ai']);

export interface HeaderItem {
  id: HeaderItemId;
  /** Width with its text, in px (including its margin). */
  full: number;
  /** Width as an icon only. Equal to `full` when there is no text to drop. */
  compact: number;
}

export interface HeaderPlan {
  /** Items drawn as an icon only. */
  compact: ReadonlySet<HeaderItemId>;
  /** Items that moved into the overflow menu. */
  overflow: ReadonlySet<HeaderItemId>;
  /** The `⋯` button is needed for the overflow (it may exist anyway). */
  overflowing: boolean;
}

/** Room kept for the title/URL before anything else shrinks. */
export const TITLE_MIN = 56;
/** The `⋯` button itself. */
export const MENU_BUTTON = 24;

/**
 * @param width     header width in px
 * @param fixed     everything that is not in `items` and never moves: dot,
 *                  count, window buttons, padding
 * @param items     the optional badges that are present right now
 * @param menuAlways the `⋯` button is drawn even with nothing overflowing
 *                  (browser panels), so its width is already in the budget
 */
export function planHeader(width: number, fixed: number, items: readonly HeaderItem[], menuAlways: boolean): HeaderPlan {
  const compact = new Set<HeaderItemId>();
  const overflow = new Set<HeaderItemId>();
  const byId = new Map(items.map((i) => [i.id, i]));
  const order = HIDE_ORDER.filter((id) => byId.has(id));
  const budget = width - fixed - TITLE_MIN;

  const used = (): number => {
    let sum = 0;
    for (const id of order) {
      if (overflow.has(id)) continue;
      const item = byId.get(id)!;
      sum += compact.has(id) ? item.compact : item.full;
    }
    if (overflow.size > 0 || menuAlways) sum += MENU_BUTTON;
    return sum;
  };

  // A width that was never measured (0) must not hide everything.
  if (!(width > 0)) return { compact, overflow, overflowing: false };

  for (const id of order) {
    if (used() <= budget) break;
    if (byId.get(id)!.compact < byId.get(id)!.full) compact.add(id);
  }
  for (const id of order) {
    if (used() <= budget) break;
    if (PINNED.has(id)) continue;
    overflow.add(id);
  }
  return { compact, overflow, overflowing: overflow.size > 0 };
}
