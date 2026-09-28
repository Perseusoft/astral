/**
 * The half of ambient motion that CSS cannot express (§20.4).
 *
 * `theme.ambient` asks for continuous motion — a mark that breathes, a halo
 * that pulses, a ramp that travels. Continuous is the hard word. Every other
 * effect in the vocabulary is finite and triggered, so it ends whether or not
 * anyone is watching; a loop does not, which is why the spec's rules for this
 * block are stricter than for `motion` and why four of them are decisions a
 * stylesheet cannot make:
 *
 *   - **only in view, only when visible.** A role animates while its panel
 *     intersects the viewport and the document is visible. Off-screen or in a
 *     background tab it rests, and nothing accumulates to be replayed.
 *   - **a loop with an end.** After `THEME_FLOOR.ambient_run_ms_max` in view
 *     without interaction the loop rests at frame 0. Interaction with the
 *     panel, or the panel leaving and re-entering view, restarts it. WCAG 2.2.2
 *     wants a way to stop content that moves for more than five seconds; the
 *     reduce-motion setting is that mechanism and this is the defence in depth
 *     for a reader who has not found it. It is also the point where a service
 *     stops being able to pull at someone's attention indefinitely.
 *   - **one panel at a time.** At most `THEME_FLOOR.ambient_panels_max` panel
 *     animates in one viewport: the one most recently interacted with, else the
 *     one nearest the viewport's centre. A chat with three branded services in
 *     it is not a chat with three breathing logos.
 *   - **after entrance, never during.** Ambience starts once the panel's
 *     `entrance` and `stagger` have settled, so the reader sees one thing
 *     arrive and then rest, rather than two motions at once.
 *
 * The output is one attribute, `data-uadp-ambient-run`, on the themed region.
 * The stylesheet keys every ambient rule off `='on'`, so taking the attribute
 * away is a full stop at the rest frame — not a slower cycle, not a smaller
 * one. That is also why the reduced-motion veto does not live here: it is a
 * `@media` block with `!important`, so it holds even if this module never runs,
 * and this module only ever decides whether motion that is already permitted
 * should be happening *right now*.
 */

import { THEME_FLOOR } from '@astral/uadp-core';

/** What the stylesheet reads. Anything but `on` is the rest frame. */
const RUN_ATTR = 'data-uadp-ambient-run';

interface Runner {
  el: HTMLElement;
  /** False while the caller has no ambient role to run at all. */
  enabled: boolean;
  /** True while the panel intersects the viewport. */
  visible: boolean;
  /** True once the run cap has elapsed without interaction. */
  rested: boolean;
  /** True until the entrance has settled. */
  settling: boolean;
  /** When the reader last touched this panel. Breaks the "which panel" tie. */
  touchedAt: number;
  capTimer: ReturnType<typeof setTimeout> | null;
  settleTimer: ReturnType<typeof setTimeout> | null;
  observer: IntersectionObserver | null;
  detach: Array<() => void>;
}

const runners = new Set<Runner>();

/** How far this element's centre is from the viewport's. Ties are broken by it. */
function distanceFromCentre(el: HTMLElement): number {
  if (typeof window === 'undefined' || typeof el.getBoundingClientRect !== 'function') {
    return Number.POSITIVE_INFINITY;
  }
  const rect = el.getBoundingClientRect();
  const dx = rect.left + rect.width / 2 - window.innerWidth / 2;
  const dy = rect.top + rect.height / 2 - window.innerHeight / 2;
  return Math.hypot(dx, dy);
}

function documentVisible(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState !== 'hidden';
}

/**
 * Decide which single panel may animate, and write the attribute for all of
 * them.
 *
 * Deliberately recomputed from scratch on every change rather than patched
 * incrementally: the state is four booleans and a timestamp per panel, the
 * panels in a viewport are countable on one hand, and an incremental version of
 * this is how "two logos are breathing" becomes a bug nobody can reproduce.
 */
function elect(): void {
  const visible = documentVisible();
  const eligible = [...runners].filter(
    (runner) => visible && runner.enabled && runner.visible && !runner.rested && !runner.settling,
  );
  // Most recently touched first; among untouched panels, nearest the viewport's
  // centre. Then the floor does the cutting: `ambient_panels_max` is 1 today and
  // this reads it rather than assuming it.
  eligible.sort((a, b) =>
    b.touchedAt !== a.touchedAt
      ? b.touchedAt - a.touchedAt
      : distanceFromCentre(a.el) - distanceFromCentre(b.el),
  );
  const running = new Set(eligible.slice(0, THEME_FLOOR.ambient_panels_max));

  for (const runner of runners) {
    // The attribute is only ever `on` or absent. A third value would be a state
    // the stylesheet has no rule for, which reads as "still" by accident rather
    // than by decision.
    if (running.has(runner)) runner.el.setAttribute(RUN_ATTR, 'on');
    else runner.el.removeAttribute(RUN_ATTR);
  }
}

/** Start (or restart) the run cap for one panel. */
function arm(runner: Runner): void {
  if (runner.capTimer) clearTimeout(runner.capTimer);
  runner.rested = false;
  runner.capTimer = setTimeout(() => {
    runner.rested = true;
    elect();
  }, THEME_FLOOR.ambient_run_ms_max);
}

export interface AmbientRunner {
  /** Call when the set of active ambient roles changes. */
  setEnabled(enabled: boolean): void;
  /** Stop observing and drop every timer. Idempotent. */
  dispose(): void;
}

/**
 * Attach the run controller to a themed region.
 *
 * `settleMs` is how long the panel's entrance takes: ambience waits that long
 * before its first frame. Everything else is read from the floor.
 */
export function attachAmbientRunner(
  el: HTMLElement,
  options: { enabled: boolean; settleMs?: number } = { enabled: false },
): AmbientRunner {
  const runner: Runner = {
    el,
    enabled: options.enabled,
    // No IntersectionObserver (jsdom, an old engine) means we cannot tell, and
    // the honest default is "it is on screen": the run cap and the reduce-motion
    // veto still bound it, so the failure mode is a loop that ends after a
    // minute rather than one that never starts.
    visible: true,
    rested: false,
    settling: true,
    touchedAt: 0,
    capTimer: null,
    settleTimer: null,
    observer: null,
    detach: [],
  };
  runners.add(runner);

  const touch = (): void => {
    runner.touchedAt = Date.now();
    arm(runner);
    elect();
  };

  for (const event of ['pointerdown', 'keydown', 'focusin'] as const) {
    const handler = () => touch();
    el.addEventListener(event, handler, { passive: true });
    runner.detach.push(() => el.removeEventListener(event, handler));
  }

  if (typeof IntersectionObserver === 'function') {
    runner.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const nowVisible = entry.isIntersecting;
          // Re-entering view is a restart: the reader has come back to this
          // panel, which is the same signal as touching it.
          if (nowVisible && !runner.visible) arm(runner);
          runner.visible = nowVisible;
        }
        elect();
      },
      // Threshold 0 — any intersection at all. A fraction-of-the-target
      // threshold is wrong for the thing being observed: a panel taller than
      // the viewport can never reach 10% of ITS OWN area on screen, so a
      // maximised panel would have counted as off-screen and rested forever.
      // "Any pixel of this panel is visible" is the question; this is it.
      { threshold: 0 },
    );
    runner.observer.observe(el);
  }

  if (typeof document !== 'undefined') {
    const onVisibility = () => elect();
    document.addEventListener('visibilitychange', onVisibility);
    runner.detach.push(() => document.removeEventListener('visibilitychange', onVisibility));
  }

  runner.settleTimer = setTimeout(
    () => {
      runner.settling = false;
      arm(runner);
      elect();
    },
    Math.max(0, options.settleMs ?? 0),
  );

  elect();

  return {
    setEnabled(enabled: boolean) {
      if (runner.enabled === enabled) return;
      runner.enabled = enabled;
      if (enabled) arm(runner);
      elect();
    },
    dispose() {
      if (!runners.has(runner)) return;
      runners.delete(runner);
      runner.observer?.disconnect();
      if (runner.capTimer) clearTimeout(runner.capTimer);
      if (runner.settleTimer) clearTimeout(runner.settleTimer);
      for (const off of runner.detach) off();
      runner.detach = [];
      el.removeAttribute(RUN_ATTR);
      elect();
    },
  };
}

/** For tests: how many panels currently hold a run controller. */
export function ambientRunnerCount(): number {
  return runners.size;
}
