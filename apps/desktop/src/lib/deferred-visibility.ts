/**
 * When a "we are working on it" surface is allowed on screen.
 *
 * A loading state has two ways to be wrong and they pull in opposite
 * directions. Show it the instant work starts and a fast answer makes it strobe
 * — a frame of chrome appearing and vanishing reads as a glitch, not as
 * progress, and the screen it flashed over is the one the reader was already
 * looking at. Show it late and hold it long and a fast answer is made slow on
 * purpose.
 *
 * So two numbers, and both are chosen rather than guessed:
 *
 *   **Grace — 240ms.** Nothing is shown until work has been outstanding this
 *   long. The brief's own floor is explicit: an answer that lands in 200ms must
 *   never show a loading screen at all, so the grace has to sit above 200. It
 *   also has to stay well under the ~1s mark where the *absence* of feedback
 *   starts to read as a hung app (Nielsen's 0.1s / 1s / 10s response-time
 *   limits — 0.1s feels instantaneous, up to 1s the user keeps their train of
 *   thought unaided). 240ms clears the first with margin and leaves three
 *   quarters of a second before the second matters.
 *
 *   **Minimum visible — 480ms.** Once it is up it stays up this long, even if
 *   the answer lands immediately after. Two grace-beats, and above the ~300ms
 *   below which a transient element is perceived as a flicker rather than as a
 *   state that existed. The worst case this adds is bounded and small: work
 *   that finishes at 241ms is reported as finished at 720ms.
 *
 * An agentic turn is an LLM call plus one or more HTTP fetches and is never
 * close to either number, so in practice the grace elapses every time and these
 * defend exactly two cases — a cached or instantly-refused turn, and a status
 * that blips through idle mid-turn. Both of those are the ones that look broken.
 *
 * The falling edge is deliberately cancellable: if `active` goes false and true
 * again inside the minimum-visible window, the hide that was scheduled is
 * dropped. That is what makes a one-frame blip in the source signal invisible
 * instead of a flash. Past the window the surface does hide and re-show, which
 * is correct — that far apart, it is two pieces of work and not one.
 */
import { createSignal, createEffect, onCleanup } from 'solid-js';

/** Milliseconds of work that must elapse before a loading surface appears. */
export const LOADING_GRACE_MS = 240;

/** Milliseconds a loading surface stays up once it has appeared. */
export const LOADING_MIN_VISIBLE_MS = 480;

export interface DeferredVisibilityOptions {
  graceMs?: number;
  minVisibleMs?: number;
}

export interface VisibilityGate {
  /** Report whether work is currently in flight. */
  set(active: boolean): void;
  /** Drop every pending timer. Call when the owner goes away. */
  dispose(): void;
}

/**
 * The timing rule on its own, with no framework in it.
 *
 * Split out from the Solid wrapper below so it can be tested for what it is: a
 * small state machine over a clock. A test that has to stand up a reactive
 * graph to find out whether a 240ms delay is 240ms is testing the wrong thing,
 * and in this repo's Vitest setup it would not even run — `solid-js` resolves
 * to the SSR build there, where `createEffect` is a no-op.
 */
export function createVisibilityGate(
  onChange: (visible: boolean) => void,
  options: DeferredVisibilityOptions = {},
): VisibilityGate {
  const graceMs = options.graceMs ?? LOADING_GRACE_MS;
  const minVisibleMs = options.minVisibleMs ?? LOADING_MIN_VISIBLE_MS;

  let visible = false;
  let showTimer: ReturnType<typeof setTimeout> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let shownAt = 0;

  const clearShow = () => {
    if (showTimer) clearTimeout(showTimer);
    showTimer = null;
  };
  const clearHide = () => {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
  };
  const emit = (next: boolean) => {
    if (next === visible) return;
    visible = next;
    onChange(next);
  };

  return {
    set(active: boolean) {
      if (active) {
        // Work resumed (or never stopped): any pending hide is void. This is
        // the blip absorber — without it a status that touches idle for one
        // tick between two phases of one turn tears the surface off screen.
        clearHide();
        if (visible || showTimer) return;
        showTimer = setTimeout(() => {
          showTimer = null;
          shownAt = Date.now();
          emit(true);
        }, graceMs);
        return;
      }

      // Work finished. If the surface never made it up, it never will for this
      // round — drop the pending show rather than flashing it after the fact.
      clearShow();
      if (!visible || hideTimer) return;
      const remaining = Math.max(0, minVisibleMs - (Date.now() - shownAt));
      if (remaining === 0) {
        emit(false);
        return;
      }
      hideTimer = setTimeout(() => {
        hideTimer = null;
        emit(false);
      }, remaining);
    },
    dispose() {
      clearShow();
      clearHide();
    },
  };
}

/**
 * The same rule as a Solid accessor: "is work in flight" in, "should the
 * loading surface be on screen" out.
 *
 * Owns its timers and clears them on cleanup, so it is safe inside a component
 * that unmounts mid-turn.
 */
export function createDeferredVisibility(
  active: () => boolean,
  options: DeferredVisibilityOptions = {},
): () => boolean {
  const [visible, setVisible] = createSignal(false);
  const gate = createVisibilityGate(setVisible, options);
  createEffect(() => gate.set(active()));
  onCleanup(() => gate.dispose());
  return visible;
}
