/**
 * Tooltip — the house primitive, drawn by us because nobody else will.
 *
 * Astral has always written its tooltips as `title` plus a matching
 * `aria-label`, and on the desktop build not one of them has ever appeared.
 * That is not a bug in any component: WebKit does not draw `title` tooltips
 * itself. It hands the text to the embedding application through a private
 * UI-delegate hook (`_webView:setToolTip:`), and Safari is the application that
 * implements it. Tauri's webview layer (wry) does not — there is no mention of
 * a tooltip anywhere in its source — so in a WKWebView every `title` in this
 * app is a string that reaches the platform and stops. WebView2 on Windows
 * draws them, which is exactly why the gap survived review: the markup was
 * right and the behaviour depended on which machine you opened it on.
 *
 * So the text has to come back into the page. Two ways to do that, and only one
 * of them is finishable:
 *
 *   - wrap every control in a `<Tooltip>` component — several hundred call
 *     sites across the app, the renderer and the design system, each an
 *     opportunity to forget one, and the ones most worth having (an icon-only
 *     button in a top bar) are exactly the ones written most tersely;
 *   - adopt what is already there. Every control already carries the text, in
 *     the attribute the platform ignores. One listener on the document reads
 *     it, and the whole app has tooltips at once — including `packages/
 *     uadp-renderer`, which this package cannot reach from a call site.
 *
 * This is the second. `TooltipLayer` is mounted once, at the app root.
 *
 * Three things it is careful about:
 *
 *   1. **It moves the attribute rather than copying it.** An adopted `title`
 *      becomes `data-astral-tip`, so on a platform that DOES draw native
 *      tooltips the user gets one tooltip and not two. If Solid later rewrites
 *      `title` (the text is reactive on toggles — "Open menu" / "Close menu"),
 *      the next hover re-adopts the new text.
 *   2. **It does not cost the control its name.** `title` is the accessible
 *      name of last resort. Where an element had nothing else — no
 *      `aria-label`, no `aria-labelledby`, no text — the text is written to
 *      `aria-label` before the attribute is taken away, so a screen reader is
 *      no worse off than it was. Where the element already had a name, nothing
 *      is touched: `title` was never the name there, and overwriting it would
 *      rename the control.
 *   3. **It renders in a portal on `document.body`.** A tooltip belongs to the
 *      viewport, not to the box it came from. Rendering it in place would put
 *      it inside whatever `overflow: hidden`, `transform` or z-index island the
 *      control happens to live in — panels here are all three — and it would be
 *      clipped by the very chrome it is explaining.
 */

import { createEffect, createSignal, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { Portal } from 'solid-js/web';

/** The attribute an adopted `title` is parked in. */
export const TIP_ATTR = 'data-astral-tip';

/** How long the pointer must rest before an explanation appears. */
const DEFAULT_DELAY_MS = 420;

/* ────────────────────────────────────────────────────────────────────
 * Placement — pure, because it is the part worth testing
 * ──────────────────────────────────────────────────────────────────── */

export interface TipBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Which side of its control the bubble prefers. */
export type TipSide = 'below' | 'above';

/**
 * Marks a container whose controls sit directly over a native webview (a
 * browser panel's toolbar sits right above the page). The page paints above
 * every pixel of the main webview's DOM and tooltips are not masked out of it,
 * so a bubble below such a control would be hidden behind the page. Controls
 * inside the container get their bubble above instead. Value: `above`.
 */
export const TIP_SIDE_ATTR = 'data-tip-side';

export interface TipPlacement {
  x: number;
  y: number;
  /** True when the tooltip had to go above its anchor to stay on screen. */
  above: boolean;
}

/**
 * Where the bubble goes: under the control, centred, and inside the window.
 *
 * Below by default — a tooltip above a control covers the thing the user is
 * about to click on the way to it. It flips above only when below genuinely
 * does not fit AND above does, so a control near the bottom edge is explained
 * rather than explained off-screen; when neither fits the bubble stays below
 * and is clamped, because a clipped explanation still says more than none.
 *
 * `x` is clamped, never flipped. Horizontal position carries no meaning here —
 * the bubble points at nothing — so sliding it along the edge keeps the whole
 * sentence readable where a flip would only move the clipping to the far side.
 */
export function placeTooltip(
  anchor: TipBox,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 8,
  margin = 8,
  prefer: TipSide = 'below',
): TipPlacement {
  const below = anchor.y + anchor.height + gap;
  const above = anchor.y - gap - tip.height;
  const fitsBelow = below + tip.height <= viewport.height - margin;
  const fitsAbove = above >= margin;
  const useAbove = prefer === 'above' ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;

  const centred = anchor.x + anchor.width / 2 - tip.width / 2;
  const maxX = Math.max(margin, viewport.width - margin - tip.width);
  const x = Math.min(Math.max(centred, margin), maxX);

  return { x, y: useAbove ? above : below, above: useAbove };
}

/* ────────────────────────────────────────────────────────────────────
 * Adoption
 * ──────────────────────────────────────────────────────────────────── */

/** True when the element already says what it is without borrowing `title`. */
function alreadyNamed(el: Element): boolean {
  return (
    el.hasAttribute('aria-label') ||
    el.hasAttribute('aria-labelledby') ||
    (el.textContent ?? '').trim().length > 0
  );
}

/**
 * The text to show for an element, taking over its `title` the first time.
 *
 * Returns null for an element with nothing to say — including one whose `title`
 * is empty, which is how a component says "no tooltip here" (`title={undefined}`
 * on a collapsed control) and must not become an empty bubble.
 */
export function tipTextFor(el: Element): string | null {
  const native = el.getAttribute('title');
  if (native !== null) {
    const text = native.trim();
    el.removeAttribute('title');
    if (text.length === 0) {
      el.removeAttribute(TIP_ATTR);
      return null;
    }
    if (!alreadyNamed(el)) el.setAttribute('aria-label', text);
    el.setAttribute(TIP_ATTR, text);
    return text;
  }
  const kept = el.getAttribute(TIP_ATTR);
  return kept !== null && kept.length > 0 ? kept : null;
}

/* ────────────────────────────────────────────────────────────────────
 * The layer
 * ──────────────────────────────────────────────────────────────────── */

export interface TooltipLayerProps {
  /** Hover dwell before the bubble appears. Keyboard focus never waits. */
  delayMs?: number;
}

interface ShownTip {
  text: string;
  anchor: TipBox;
  prefer: TipSide;
}

/**
 * Mount once, at the top of the app. Renders nothing until something is hovered.
 */
export function TooltipLayer(props: TooltipLayerProps): JSX.Element {
  const [tip, setTip] = createSignal<ShownTip | null>(null);
  const [pos, setPos] = createSignal<TipPlacement | null>(null);
  let bubble: HTMLDivElement | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let anchorEl: Element | null = null;

  const clearTimer = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const hide = (): void => {
    clearTimer();
    anchorEl = null;
    setPos(null);
    setTip(null);
  };

  const showFor = (el: Element, text: string): void => {
    const r = el.getBoundingClientRect();
    // A control scrolled out of view, or collapsed to nothing, has no place to
    // hang an explanation from.
    if (r.width === 0 && r.height === 0) return;
    setPos(null);
    const prefer: TipSide =
      el.closest(`[${TIP_SIDE_ATTR}]`)?.getAttribute(TIP_SIDE_ATTR) === 'above' ? 'above' : 'below';
    setTip({ text, anchor: { x: r.x, y: r.y, width: r.width, height: r.height }, prefer });
  };

  const consider = (target: EventTarget | null, immediate: boolean): void => {
    const el =
      target instanceof Element ? target.closest(`[title],[${TIP_ATTR}]`) : null;
    if (el === null) {
      hide();
      return;
    }
    if (el === anchorEl) return;
    clearTimer();
    anchorEl = el;
    const text = tipTextFor(el);
    if (text === null) {
      // Nothing to say here, but the pointer HAS left whatever it was on.
      setTip(null);
      setPos(null);
      return;
    }
    if (immediate) {
      showFor(el, text);
      return;
    }
    setTip(null);
    setPos(null);
    timer = setTimeout(() => showFor(el, text), props.delayMs ?? DEFAULT_DELAY_MS);
  };

  onMount(() => {
    const onPointerOver = (e: PointerEvent): void => {
      // Touch and pen have no hover. A tooltip on tap would land on top of the
      // thing that was tapped, after it has already been activated.
      if (e.pointerType !== 'mouse') return;
      consider(e.target, false);
    };
    // Keyboard focus explains itself at once — a user who cannot see the
    // pointer has no other way to ask. Focus taken by a CLICK does not: the
    // button has already been pressed, and an explanation arriving on top of
    // the thing just used is noise. `:focus-visible` is the browser's own
    // answer to which of the two happened.
    const onFocusIn = (e: FocusEvent): void => {
      const el = e.target;
      if (!(el instanceof Element)) return;
      try {
        if (!el.matches(':focus-visible')) return;
      } catch {
        /* A engine without the selector keeps the old behaviour: explain it. */
      }
      consider(el, true);
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide();
    };

    // Capture throughout: a control that stops propagation (panel headers stop
    // mousedown to keep a click off the drag handler) must not also be able to
    // stop itself being explained.
    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', hide, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerleave', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);

    onCleanup(() => {
      clearTimer();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', hide, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerleave', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    });
  });

  // Measure, then place. The bubble is in the DOM and invisible for one frame
  // because its height depends on how the sentence wraps, and a tooltip that
  // jumps into position after appearing is worse than one that appears placed.
  createEffect(() => {
    const shown = tip();
    if (shown === null) return;
    const frame = requestAnimationFrame(() => {
      if (bubble === undefined) return;
      const r = bubble.getBoundingClientRect();
      setPos(
        placeTooltip(
          shown.anchor,
          { width: r.width, height: r.height },
          { width: window.innerWidth, height: window.innerHeight },
          8,
          8,
          shown.prefer,
        ),
      );
    });
    onCleanup(() => cancelAnimationFrame(frame));
  });

  return (
    <Show when={tip()}>
      {(shown) => (
        <Portal mount={document.body}>
          <div
            ref={bubble}
            role="tooltip"
            data-astral-tooltip=""
            style={{
              position: 'fixed',
              left: `${pos()?.x ?? 0}px`,
              top: `${pos()?.y ?? 0}px`,
              visibility: pos() === null ? 'hidden' : 'visible',
              'z-index': '2147483000',
              'max-width': '280px',
              padding: '6px 9px',
              'border-radius': '7px',
              background: 'var(--panel-bg, rgba(14,10,24,0.96))',
              'backdrop-filter': 'blur(12px) saturate(140%)',
              border: '1px solid var(--border-default, rgba(255,255,255,0.12))',
              'box-shadow': 'var(--shadow-panel, 0 8px 32px rgba(0,0,0,0.5))',
              color: 'var(--text-primary, #fff)',
              font: 'inherit',
              'font-size': 'var(--font-caption, 11px)',
              'font-weight': 'var(--font-weight-regular, 400)',
              'line-height': '1.45',
              'text-align': 'left',
              'white-space': 'pre-line',
              'pointer-events': 'none',
            }}
          >
            {shown().text}
          </div>
        </Portal>
      )}
    </Show>
  );
}

export default TooltipLayer;
