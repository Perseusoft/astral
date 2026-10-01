/**
 * The tour's state machine, and the one rule that makes it survive this UI:
 * a step whose target is not on screen is skipped, not pointed at.
 *
 * Skipping is where tours break, and it breaks in a way nobody notices in
 * review: the next button advances to a step whose control was never rendered,
 * the spotlight lands on nothing, and pressing Next again lands on nothing else.
 * So "advance" here does not mean "index + 1" — it means "the next step that is
 * actually present", with the end of the list as the terminal case rather than a
 * place to get stuck. `nextPresent` / `prevPresent` are pure and own that rule;
 * `tour.test.ts` holds them.
 *
 * Persistence: one durable key, written when the tour is offered and again when
 * it is finished or skipped. A first-run thing that can resurrect itself is a
 * first-run thing that will, and a returning user must never be dropped back
 * into a tour they already walked. Starting it again is always possible — from
 * the welcome dialog, which the topbar's Help button opens — and that path
 * ignores the flag entirely, because then it is the user asking.
 */

import { createSignal } from 'solid-js';
import { tourSteps, type TourStep } from '../lib/tour-steps';

/** Durable. Versioned so a reworked tour can be offered again on purpose. */
export const TOUR_SEEN_KEY = 'astral:tour:v1';

/* ────────────────────────────────────────────────────────────────────
 * Seen state
 * ──────────────────────────────────────────────────────────────────── */

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(TOUR_SEEN_KEY) === '1';
  } catch {
    // No storage, no memory. Offering a tour on every single launch to someone
    // who cannot be remembered is worse than never offering it.
    return true;
  }
}

export function markTourSeen(): void {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, '1');
  } catch {
    /* noop */
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Sequencing — pure
 * ──────────────────────────────────────────────────────────────────── */

/** Is this step's target on screen right now? */
export type PresenceCheck = (step: TourStep) => boolean;

/**
 * The first present step at or after `from`, or null when there is none left.
 *
 * Null is the signal to end the tour. It is not an error and it is not a
 * no-op: a tour that runs out of present steps has finished, and saying so is
 * what stops it stranding someone on a blank final step.
 */
export function nextPresent(
  steps: readonly TourStep[],
  from: number,
  present: PresenceCheck,
): number | null {
  for (let i = Math.max(0, from); i < steps.length; i++) {
    if (present(steps[i])) return i;
  }
  return null;
}

/** The last present step at or before `from`, or null when there is none. */
export function prevPresent(
  steps: readonly TourStep[],
  from: number,
  present: PresenceCheck,
): number | null {
  for (let i = Math.min(from, steps.length - 1); i >= 0; i--) {
    if (present(steps[i])) return i;
  }
  return null;
}

/** How many steps the user will actually be shown, given what is on screen. */
export function countPresent(steps: readonly TourStep[], present: PresenceCheck): number {
  return steps.reduce((n, step) => (present(step) ? n + 1 : n), 0);
}

/** Which of those this index is, 1-based. Zero when the step is not present. */
export function positionOf(
  steps: readonly TourStep[],
  index: number,
  present: PresenceCheck,
): number {
  if (index < 0 || index >= steps.length || !present(steps[index])) return 0;
  return countPresent(steps.slice(0, index + 1), present);
}

/* ────────────────────────────────────────────────────────────────────
 * The DOM presence check
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The real check: the element exists, has a box, and that box is on screen.
 *
 * Size and position matter as much as existence. The workspace sidebar's rows
 * exist in the DOM when the sidebar is collapsed; a panel dragged off the right
 * edge exists at coordinates nobody can see. Both are steps to skip.
 */
export function domPresence(step: TourStep): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.querySelector(step.selector);
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  return (
    rect.x < window.innerWidth &&
    rect.y < window.innerHeight &&
    rect.x + rect.width > 0 &&
    rect.y + rect.height > 0
  );
}

/* ────────────────────────────────────────────────────────────────────
 * The store
 * ──────────────────────────────────────────────────────────────────── */

export interface TourStore {
  readonly active: boolean;
  /** The step being shown, or null when the tour is not running. */
  readonly step: TourStep | null;
  /** 1-based position among the steps that are actually present. */
  readonly position: number;
  /** How many steps are present. */
  readonly total: number;
  readonly hasBack: boolean;
  /**
   * Begin. `offered` marks the tour as seen immediately — used by the first-run
   * path, where the point is that it is offered exactly once whatever the user
   * then does with it. A user who starts it from the welcome dialog passes
   * nothing, because they can ask again as often as they like.
   */
  start(options?: { offered?: boolean }): void;
  next(): void;
  back(): void;
  /** Leave, from any step, for any reason — Escape, the skip button, a close. */
  stop(): void;
  /** Run the current step's example, if it has one. */
  runDemo(): void;
}

/**
 * @param present where a step's target has to be for the step to be shown
 * @param source  the catalogue. Injectable so a test can drive the sequencing
 *                with a fixture instead of thirteen real selectors — the store's
 *                job is the order, not the copy.
 */
export function createTourStore(
  present: PresenceCheck = domPresence,
  source: () => TourStep[] = tourSteps,
): TourStore {
  const [steps, setSteps] = createSignal<TourStep[]>([]);
  const [index, setIndex] = createSignal<number | null>(null);

  const current = (): TourStep | null => {
    const i = index();
    if (i === null) return null;
    return steps()[i] ?? null;
  };

  /** Undo whatever the step we are leaving opened. */
  function undoCurrent(): void {
    current()?.demo?.undo?.();
  }

  function goFrom(from: number, direction: 1 | -1): void {
    const list = steps();
    const target =
      direction === 1 ? nextPresent(list, from, present) : prevPresent(list, from, present);
    if (target === null) {
      // Forwards: the tour is over. Backwards: there is nothing behind the first
      // present step, so stay put rather than silently ending — pressing Back
      // must never be a way to leave by accident.
      if (direction === 1) stop();
      return;
    }
    setIndex(target);
  }

  function start(options?: { offered?: boolean }): void {
    const list = source();
    setSteps(list);
    const first = nextPresent(list, 0, present);
    if (options?.offered) markTourSeen();
    if (first === null) {
      // Nothing to show at all — a window too small for any of it, or a shell
      // that has not mounted. Mark it seen so it does not queue up behind the
      // user forever, and show nothing.
      markTourSeen();
      setIndex(null);
      return;
    }
    setIndex(first);
  }

  function next(): void {
    const i = index();
    if (i === null) return;
    undoCurrent();
    goFrom(i + 1, 1);
  }

  function back(): void {
    const i = index();
    if (i === null) return;
    undoCurrent();
    goFrom(i - 1, -1);
  }

  function stop(): void {
    undoCurrent();
    setIndex(null);
    markTourSeen();
  }

  function runDemo(): void {
    current()?.demo?.run();
  }

  return {
    get active() {
      return index() !== null;
    },
    get step() {
      return current();
    },
    get position() {
      const i = index();
      return i === null ? 0 : positionOf(steps(), i, present);
    },
    get total() {
      return countPresent(steps(), present);
    },
    get hasBack() {
      const i = index();
      return i !== null && prevPresent(steps(), i - 1, present) !== null;
    },
    start,
    next,
    back,
    stop,
    runDemo,
  };
}

/** The app's instance. Tests build their own with a fake presence check. */
export const tourStore = createTourStore();
