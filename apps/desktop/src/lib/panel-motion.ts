/**
 * Keeping a native webview on its panel while the panel animates.
 *
 * ## The bug this exists for
 *
 * A browser / streaming panel body measures its placeholder with
 * `getBoundingClientRect()` and hands the rect to Rust. That rect includes CSS
 * transforms. A freshly spawned panel runs `.panel-entering`
 * (`index.css`: `translateX(-40px) scale(0.94)` → identity over 400ms, centre
 * origin), and the body's first measurement ran one frame after mount — at the
 * keyframe's first frame. The webview was mounted 6% smaller and 40px to the
 * left, and nothing ever corrected it: `ResizeObserver` does not fire for
 * transforms, and no store value changed when the animation finished.
 * Measured on a 959×598 Twitch panel at (48,27): the webview landed at
 * x 38–939 / y 112–607, exactly `centre + 0.94·(p − centre) − 40`.
 *
 * The arrangement menu has the sibling problem: it moves panels with a 300ms
 * `left/top/width/height` transition, the body re-measured one frame after the
 * store changed, and a position-only transition never fires `ResizeObserver`
 * either — so the webview stayed where the transition *started*.
 *
 * ## What this does
 *
 *  - {@link isPanelTransformAnimating}: is the panel frame's own transform
 *    mid-flight? While it is, a measurement is not the panel's real geometry
 *    and must not be sent (the caller holds and retries).
 *  - {@link followPanelMotion}: while the panel frame animates anything —
 *    entrance, arrangement slide, maximize — sync every frame, and once more
 *    when each animation/transition ends or is cancelled. Also re-syncs when
 *    the canvas wrap changes size (sidebars opening shift every panel without
 *    touching any panel's own box).
 */

/** The FloatingPanel frame a placeholder lives in. */
export function panelFrameOf(node: Element): HTMLElement | null {
  return node.closest<HTMLElement>('.astral-floating-panel');
}

/** How long a follow loop may run without an end event. Longest panel motion is 400ms. */
const FOLLOW_MAX_MS = 1500;

function isLive(a: Animation): boolean {
  return a.playState === 'running' || a.pending;
}

function animatesTransform(a: Animation): boolean {
  const property = (a as Animation & { transitionProperty?: string }).transitionProperty;
  if (typeof property === 'string') return property === 'transform' || property === 'all';
  const effect = a.effect as KeyframeEffect | null;
  if (effect && typeof effect.getKeyframes === 'function') {
    return effect.getKeyframes().some((k) => 'transform' in k);
  }
  // Unknown shape: assume the worst, which only costs a frame of waiting.
  return true;
}

function ownAnimations(frame: HTMLElement): Animation[] {
  if (typeof frame.getAnimations !== 'function') return [];
  // Own animations only — a spinning icon inside the header is not the panel moving.
  return frame.getAnimations().filter((a) => {
    const target = (a.effect as KeyframeEffect | null)?.target;
    return (target === undefined || target === frame) && isLive(a);
  });
}

/** Is the frame's transform mid-animation (so its client rect is not its real geometry)? */
export function isPanelTransformAnimating(frame: HTMLElement): boolean {
  if (ownAnimations(frame).some(animatesTransform)) return true;
  // Belt and braces where the Web Animations API is not exposed: a scaled box
  // reports a client width different from its layout width.
  const layoutWidth = frame.offsetWidth;
  if (layoutWidth > 0) {
    const visual = frame.getBoundingClientRect().width;
    if (Math.abs(visual - layoutWidth) > 1) return true;
  }
  return false;
}

/** Is the frame animating anything at all (position, size or transform)? */
export function isPanelAnimating(frame: HTMLElement): boolean {
  return ownAnimations(frame).length > 0 || isPanelTransformAnimating(frame);
}

export interface PanelMotion {
  /** Sync every frame until the panel stops animating (bounded by FOLLOW_MAX_MS). */
  follow(): void;
  dispose(): void;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Follow the panel that `node` sits in. `sync` is the body's own `syncBounds`.
 * Safe to call when `node` is not inside a panel (then only the canvas-wrap
 * observer runs).
 */
export function followPanelMotion(node: HTMLElement, sync: () => void): PanelMotion {
  const frame = panelFrameOf(node);
  let rafId: number | null = null;
  let scheduled = false;
  let running = false;
  let deadline = 0;
  let disposed = false;

  const schedule = () => {
    // `running`: a `sync` that holds (panel still mid-transform) calls
    // `follow()` from inside `step`; `step` itself decides whether to go again.
    if (scheduled || running || disposed) return;
    scheduled = true;
    rafId = requestAnimationFrame(step);
  };

  function step(): void {
    scheduled = false;
    rafId = null;
    if (disposed) return;
    running = true;
    try {
      sync();
    } finally {
      running = false;
    }
    if (frame && isPanelAnimating(frame) && now() < deadline) schedule();
  }

  const follow = () => {
    if (disposed) return;
    deadline = now() + FOLLOW_MAX_MS;
    schedule();
  };

  const onStart = (e: Event) => {
    if (e.target === frame) follow();
  };
  // The final position: the frame after the last transition settles.
  const onEnd = (e: Event) => {
    if (e.target === frame && !disposed) requestAnimationFrame(() => !disposed && sync());
  };

  const START = ['transitionrun', 'transitionstart', 'animationstart'] as const;
  const END = ['transitionend', 'transitioncancel', 'animationend', 'animationcancel'] as const;
  if (frame) {
    for (const ev of START) frame.addEventListener(ev, onStart);
    for (const ev of END) frame.addEventListener(ev, onEnd);
  }

  let wrapObserver: ResizeObserver | undefined;
  const wrap = typeof document !== 'undefined' ? document.querySelector('.astral-canvas-wrap') : null;
  if (wrap && typeof ResizeObserver !== 'undefined') {
    wrapObserver = new ResizeObserver(() => follow());
    wrapObserver.observe(wrap);
  }

  return {
    follow,
    dispose() {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      if (frame) {
        for (const ev of START) frame.removeEventListener(ev, onStart);
        for (const ev of END) frame.removeEventListener(ev, onEnd);
      }
      wrapObserver?.disconnect();
    },
  };
}
