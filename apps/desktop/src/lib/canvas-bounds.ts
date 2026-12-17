import type { Size } from './panel-layout';

/**
 * How big the canvas actually is.
 *
 * Panels are positioned absolutely inside `.astral-canvas`, so that element's
 * own box is the one true answer — and it is the answer the layout never asked
 * for. It used `window.innerWidth - 310`, with the comment "280 chat + 30
 * padding", and every term in that is a guess that can be wrong:
 *
 *   • The chat sidebar is user-resizable between 260 and 560 (`astral:chat-width`)
 *     and defaults to 320, so 310 is wrong by up to 250px.
 *   • It can be closed entirely (`chatMode === 'hidden'` / `'bubble'`), and then
 *     a third of the canvas was being left unused for nothing.
 *   • The Workspace sidebar opens on the *left*, pushing the canvas across, and
 *     the guess never accounted for it at all.
 *   • `innerHeight - 180` for the topbar and input bar was, at 836, 656 — less
 *     than the 686px height the spawners themselves ask for, which is how the
 *     slot search became unreachable code.
 *
 * Measuring removes all four questions at once. The arithmetic fallback only
 * runs when there is no canvas to measure — before mount, or in a unit test —
 * and keeps a sidebar allowance on purpose: too narrow a canvas puts a panel
 * where the user can still read and drag it, too wide puts it under the chat.
 */

/** Chat sidebar default, mirrored from `ChatPanel`'s `readStoredWidth`. */
const ASSUMED_CHAT_WIDTH = 320;
/** Topbar plus input bar, the two strips the canvas sits between. */
const ASSUMED_VERTICAL_CHROME = 180;

/**
 * Where the canvas is on screen, so client coordinates can be turned into the
 * coordinates panels actually live in.
 *
 * Panel `x`/`y` are relative to `.astral-canvas`, while a MouseEvent reports
 * client coordinates. Anything that has to compare a pointer against a panel —
 * which is all of snapping — needs this one subtraction, and the Workspace
 * sidebar on the left means the offset is never zero and never constant.
 *
 * Returns `{x: 0, y: 0}` when there is no canvas to measure (before mount, in a
 * unit test). That is the identity transform, which is the right answer when
 * there is no canvas: the caller's numbers pass through unchanged rather than
 * being shifted by a guess.
 */
export function canvasOrigin(): { x: number; y: number } {
  if (typeof document !== 'undefined') {
    const el = document.querySelector('.astral-canvas');
    if (el) {
      const rect = el.getBoundingClientRect();
      return { x: Math.round(rect.left), y: Math.round(rect.top) };
    }
  }
  return { x: 0, y: 0 };
}

export function canvasSize(): Size {
  if (typeof document !== 'undefined') {
    const el = document.querySelector('.astral-canvas');
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 1 && rect.height >= 1) {
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
      }
    }
  }
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  return {
    width: Math.max(320, vw - ASSUMED_CHAT_WIDTH),
    height: Math.max(320, vh - ASSUMED_VERTICAL_CHROME),
  };
}

/** The canvas size when `.astral-canvas` is mounted and laid out, else `null`: never a guess. */
export function measuredCanvasSize(): Size | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector('.astral-canvas');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return rect.width >= 1 && rect.height >= 1 ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null;
}
