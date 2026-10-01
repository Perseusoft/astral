import { type Component, Show, For, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { Button } from '@astral/astral-ui';
import { tourStore } from '../../store/tour';
import { welcomeStore } from '../../store/welcome';
import { motionReduced } from '../../store/render-prefs';
import { isTargetUsable, placeTourBubble, veilBoxes, type Rect } from '../../lib/tour-placement';
import { t } from '../../i18n';

/**
 * The tour on screen: a dimmed veil with the current control cut out of it, and
 * one bubble that says what that control is.
 *
 * Four properties this component exists to hold, each of which is a way tours
 * normally go wrong:
 *
 *   - **It does not block the app.** The veil has `pointer-events: none` and so
 *     does the ring. The highlighted control is live — a step that says "press
 *     the sparkle for examples" can be obeyed on the spot, which is the point of
 *     teaching by doing, and the steps that can perform their own example offer a
 *     button for it as well.
 *   - **It does not steal focus.** Focus moves to the bubble's primary button
 *     only when the user is not already typing somewhere. Nothing is trapped:
 *     Tab leaves the bubble, as it should, because the app underneath is usable.
 *   - **It measures, never remembers.** The target's box is read from the live
 *     element every frame the tour is up, so dragging a panel, resizing the
 *     window or opening a sidebar moves the spotlight with it instead of leaving
 *     it behind.
 *   - **It is leaveable.** Escape, the skip button, and the dialog's own close —
 *     all three end it, from every step.
 *
 * Motion: the ring's pulse is the only animated thing here and it is not emitted
 * at all when `motionReduced()` is true, which is the OR of the OS setting and
 * the app's. The CSS in `index.css` repeats the veto under
 * `prefers-reduced-motion`, the same belt-and-braces the agentic render card uses.
 */

const BUBBLE_MAX_WIDTH = 360;

const TourGuide: Component = () => {
  const [rect, setRect] = createSignal<Rect | null>(null);
  const [viewport, setViewport] = createSignal({ width: 0, height: 0 });
  const [bubbleSize, setBubbleSize] = createSignal({ width: 320, height: 180 });

  let bubbleRef: HTMLDivElement | undefined;

  /**
   * The primary button, found by attribute rather than held by `ref`.
   *
   * `astral-ui`'s `Button` spreads its rest props onto the element, so a plain
   * data attribute is the one thing guaranteed to reach the DOM node — a `ref`
   * passed to a component depends on how that component forwards it, and this
   * one does not promise to.
   */
  const nextButton = (): HTMLButtonElement | null =>
    (bubbleRef?.querySelector('[data-tour-primary]') as HTMLButtonElement | null) ?? null;

  /** Visible = the tour is running and nothing more important is on top of it. */
  const visible = () => tourStore.active && !welcomeStore.open;

  function measure(): void {
    if (typeof window === 'undefined') return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const prevVp = viewport();
    if (prevVp.width !== vw || prevVp.height !== vh) setViewport({ width: vw, height: vh });

    const step = tourStore.step;
    if (!step) {
      setRect(null);
      return;
    }
    const el = document.querySelector(step.selector);
    if (!el) {
      setRect(null);
      return;
    }
    const box = el.getBoundingClientRect();
    const next: Rect = { x: box.x, y: box.y, width: box.width, height: box.height };
    const prev = rect();
    if (
      !prev ||
      prev.x !== next.x ||
      prev.y !== next.y ||
      prev.width !== next.width ||
      prev.height !== next.height
    ) {
      setRect(isTargetUsable(next, { width: vw, height: vh }) ? next : null);
    }

    if (bubbleRef) {
      const b = bubbleRef.getBoundingClientRect();
      const size = bubbleSize();
      if (Math.abs(size.width - b.width) > 0.5 || Math.abs(size.height - b.height) > 0.5) {
        setBubbleSize({ width: b.width, height: b.height });
      }
    }
  }

  onMount(() => {
    measure();
    let frame = 0;
    const loop = () => {
      if (visible()) measure();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    // Escape leaves, from any step. Capture so a control that swallows keydown
    // cannot make the tour unleaveable.
    const onKey = (e: KeyboardEvent) => {
      if (!visible()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        tourStore.stop();
      }
    };
    window.addEventListener('keydown', onKey, true);

    onCleanup(() => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey, true);
    });
  });

  // Bring the target into view, and take focus only if nobody is using a field.
  createEffect(() => {
    const step = tourStore.step;
    if (!visible() || !step) return;
    const el = document.querySelector(step.selector);
    if (el) {
      try {
        el.scrollIntoView({
          block: 'center',
          inline: 'nearest',
          behavior: motionReduced() ? 'auto' : 'smooth',
        });
      } catch {
        /* older WebKit without options support — the step still works */
      }
    }
    const active = document.activeElement;
    const typing =
      active instanceof HTMLElement &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.isContentEditable);
    if (!typing) setTimeout(() => nextButton()?.focus(), 0);
  });

  const placement = () =>
    placeTourBubble(rect(), bubbleSize(), viewport());

  const boxes = () => veilBoxes(rect(), viewport());

  const ringPad = 6;

  return (
    <Show when={visible() && tourStore.step}>
      {(step) => (
        <>
          {/* The veil. Four boxes around the target, never over it, and never
              in the way of a pointer. */}
          <For each={boxes()}>
            {(box) => (
              <div
                aria-hidden="true"
                style={{
                  position: 'fixed',
                  left: `${box.x}px`,
                  top: `${box.y}px`,
                  width: `${box.width}px`,
                  height: `${box.height}px`,
                  background: 'rgba(0,0,0,0.55)',
                  "pointer-events": 'none',
                  "z-index": '10040',
                }}
              />
            )}
          </For>

          {/* The ring around the live control. */}
          <Show when={rect()}>
            {(box) => (
              <div
                class={motionReduced() ? undefined : 'astral-tour-ring'}
                aria-hidden="true"
                style={{
                  position: 'fixed',
                  left: `${box().x - ringPad}px`,
                  top: `${box().y - ringPad}px`,
                  width: `${box().width + ringPad * 2}px`,
                  height: `${box().height + ringPad * 2}px`,
                  "border-radius": '12px',
                  border: '2px solid var(--accent)',
                  "pointer-events": 'none',
                  "z-index": '10041',
                }}
              />
            )}
          </Show>

          {/* The bubble. */}
          <div
            ref={bubbleRef}
            role="dialog"
            aria-modal="false"
            aria-labelledby="astral-tour-title"
            aria-describedby="astral-tour-body"
            class="astral-chrome astral-tour-bubble"
            style={{
              position: 'fixed',
              left: `${placement().x}px`,
              top: `${placement().y}px`,
              width: `min(${BUBBLE_MAX_WIDTH}px, calc(100vw - 24px))`,
              "box-sizing": 'border-box',
              padding: '14px 16px 12px',
              "border-radius": '14px',
              background: 'var(--panel-bg)',
              "backdrop-filter": 'var(--panel-blur)',
              "-webkit-backdrop-filter": 'var(--panel-blur)',
              border: '1px solid var(--border-subtle)',
              "box-shadow": 'var(--shadow-panel)',
              "z-index": '10042',
              "pointer-events": 'auto',
              display: 'flex',
              "flex-direction": 'column',
              gap: '10px',
            }}
          >
            {/* Header: position, and a close that is always reachable. */}
            <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
              <span
                style={{
                  "font-size": 'var(--font-caption)',
                  "font-weight": 'var(--font-weight-semibold)',
                  color: 'var(--accent-text)',
                  "font-variant-numeric": 'tabular-nums',
                  flex: '1',
                }}
              >
                {t('tour.progress', {
                  n: String(tourStore.position),
                  total: String(tourStore.total),
                })}
              </span>
              <button
                onClick={() => tourStore.stop()}
                title={t('tour.close')}
                aria-label={t('tour.close')}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  "align-items": 'center',
                  "justify-content": 'center',
                  width: '44px',
                  height: '44px',
                  margin: '-10px -10px -10px 0',
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div>
              <h2
                id="astral-tour-title"
                style={{
                  "font-size": 'var(--font-body)',
                  "font-weight": 'var(--font-weight-semibold)',
                  color: 'var(--text-primary)',
                  margin: '0 0 4px',
                }}
              >
                {t(step().titleKey)}
              </h2>
              <p
                id="astral-tour-body"
                style={{
                  "font-size": 'var(--font-small)',
                  color: 'var(--text-secondary)',
                  "line-height": '1.55',
                  margin: '0',
                }}
              >
                {t(step().bodyKey)}
              </p>
            </div>

            {/* Teach by doing: when a step can perform its own example, it does. */}
            <Show when={step().demo}>
              {(demo) => (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => tourStore.runDemo()}
                  title={t('tour.demo_tip')}
                  style={{ "min-height": '44px', width: '100%' }}
                >
                  {t(demo().labelKey)}
                </Button>
              )}
            </Show>

            <div
              style={{
                display: 'flex',
                "align-items": 'center',
                gap: '8px',
                "flex-wrap": 'wrap',
              }}
            >
              <Button
                variant="ghost"
                size="md"
                onClick={() => tourStore.stop()}
                title={t('tour.skip_tip')}
                style={{ "min-height": '44px' }}
              >
                {t('tour.skip')}
              </Button>
              {/* The pair travels together, pushed right by a margin rather
                  than by a spacer element: at 320px a zero-width flex child
                  still took a line of its own and broke the row in two. */}
              <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "margin-left": 'auto' }}>
              <Show when={tourStore.hasBack}>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => tourStore.back()}
                  title={t('tour.back_tip')}
                  style={{ "min-height": '44px' }}
                >
                  {t('tour.back')}
                </Button>
              </Show>
              <Button
                data-tour-primary
                variant="primary"
                size="md"
                onClick={() => tourStore.next()}
                title={tourStore.position >= tourStore.total ? t('tour.done_tip') : t('tour.next_tip')}
                style={{ "min-height": '44px' }}
              >
                {tourStore.position >= tourStore.total ? t('tour.done') : t('tour.next')}
              </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </Show>
  );
};

export default TourGuide;
