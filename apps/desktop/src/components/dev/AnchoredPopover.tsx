/**
 * A popover anchored to a button, drawn through a `<Portal>` into `document.body` (#212).
 *
 * ## Why a portal
 *
 * Canvas panels (`FloatingPanel`) always carry an inline `transform: scale(1)` and a `backdrop-filter`. Either one
 * makes the panel the containing block of every `position: fixed` descendant, so a menu with
 * `left/top = button.getBoundingClientRect()` was laid out against the panel's corner instead of the window: it
 * drew far down-left of its button. Under `document.body` the menu is fixed to the viewport again, and the
 * button's rect (viewport coordinates) is the right input. `BrowserDevMenu` does the same.
 *
 * ## Placement
 *
 * `placePopup` (`lib/native-overlap.ts`): below the button and right-aligned to it, flipped above when there is no
 * room below, clamped to the window, and kept off native webviews when the window has room for that. It is
 * measured again when the content changes size, on window resize and on any scroll. A menu left open while its
 * button leaves the DOM closes. The watcher in `store/native-occlusion.ts` finds the element by its role and hides
 * the native webviews it still covers.
 *
 * ## Keyboard
 *
 * Escape closes (unless an inner control already handled it with `preventDefault`) and returns focus to the button;
 * a press outside closes; with `trapFocus` Tab and Shift+Tab stay inside (dialogs).
 */

import { type Component, type JSX, createSignal, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';

import { placePopup, toRect } from '../../lib/native-overlap';
import { nativeOcclusion } from '../../store/native-occlusion';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const AnchoredPopover: Component<{
  anchor: HTMLElement;
  role: 'menu' | 'dialog' | 'alertdialog';
  label: string;
  width: number;
  onClose: () => void;
  trapFocus?: boolean;
  /** Extra attributes (`data-*`) for the popover element. */
  attrs?: Record<string, string>;
  children: JSX.Element;
}> = (props) => {
  const [pos, setPos] = createSignal<{ left: number; top: number } | null>(null);
  // The button is read once: the caller's prop may already be gone when the cleanup below runs.
  // eslint-disable-next-line solid/reactivity
  const anchor = props.anchor;
  let el: HTMLDivElement | undefined;

  const place = () => {
    if (!el) return;
    if (!anchor.isConnected) return props.onClose();
    const height = el.getBoundingClientRect().height || el.offsetHeight;
    const p = placePopup({
      anchor: toRect(anchor.getBoundingClientRect()),
      size: { width: props.width, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
    });
    const prev = pos();
    if (!prev || prev.left !== p.left || prev.top !== p.top) setPos({ left: p.left, top: p.top });
  };

  const onPointerDown = (e: Event) => {
    const target = e.target as Node | null;
    if (!target || el?.contains(target) || anchor.contains(target)) return;
    props.onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    props.onClose();
  };

  onMount(() => {
    place();
    const again = () => place();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(again);
    if (el) observer?.observe(el);
    onCleanup(() => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', again);
      window.removeEventListener('scroll', again, true);
      observer?.disconnect();
      // Focus goes back to the button unless something else (a rename field, say) took it meanwhile.
      const active = document.activeElement;
      if (anchor.isConnected && (!active || active === document.body || el?.contains(active))) anchor.focus();
    });
  });

  const trap = (e: KeyboardEvent) => {
    if (!props.trapFocus || e.key !== 'Tab' || !el) return;
    const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return e.preventDefault();
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !el.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !el.contains(active))) { e.preventDefault(); first.focus(); }
  };

  return (
    <Portal>
      <div
        ref={el}
        role={props.role}
        aria-label={props.label}
        {...props.attrs}
        onKeyDown={trap}
        style={{
          position: 'fixed',
          left: `${pos()?.left ?? 0}px`,
          top: `${pos()?.top ?? 0}px`,
          visibility: pos() ? 'visible' : 'hidden',
          width: `${props.width}px`,
          'max-width': 'calc(100vw - 16px)',
          'max-height': 'calc(100vh - 16px)',
          'overflow-y': 'auto',
          'z-index': '10000',
          display: 'flex',
          'flex-direction': 'column',
          padding: '2px',
          border: '1px solid var(--border)',
          'border-radius': 'var(--radius-md)',
          background: 'var(--surface-1)',
          'box-shadow': '0 8px 24px rgba(0,0,0,0.35)',
          'box-sizing': 'border-box',
          color: 'var(--text-primary)',
        }}
      >
        {props.children}
      </div>
    </Portal>
  );
};
