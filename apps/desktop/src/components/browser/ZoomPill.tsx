/**
 * "110 %" pill in a browser panel's address bar (#105), shown while the page
 * is not at 100 %. It opens a small popover with -, the percent, + and Reset.
 *
 * The popover sits on top of the page, which is a native webview painting above
 * the DOM: like the bookmark popover it is a fixed `role="dialog"` in a Portal,
 * so `watchNativeOccluders` parks the webviews it crosses while it is open.
 */

import { type Component, Show, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import { ZOOM_MAX, ZOOM_MIN, zoomPercent } from '../../lib/browser-zoom';
import { placePopup, toRect } from '../../lib/native-overlap';
import { tabZoom, zoomTab } from '../../store/browser-zoom';
import { nativeOcclusion } from '../../store/native-occlusion';
import { popupBoxStyle } from '../bookmarks/shared';

const WIDTH = 200;

const buttonStyle = {
  height: '26px',
  'min-width': '26px',
  padding: '0 8px',
  'border-radius': '5px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-primary)',
  cursor: 'pointer',
  'font-size': '13px',
  'font-family': 'inherit',
} as const;

export const ZoomPill: Component<{ panelId: string }> = (props) => {
  let buttonRef: HTMLButtonElement | undefined;
  const [open, setOpen] = createSignal(false);
  const percent = () => zoomPercent(tabZoom(props.panelId));
  const zoomed = () => percent() !== 100;

  return (
    <Show when={zoomed() || open()}>
      <button
        ref={buttonRef}
        type="button"
        data-zoom-pill={props.panelId}
        aria-haspopup="dialog"
        aria-expanded={open() ? 'true' : 'false'}
        aria-label={t('browser.zoom.pill', { percent: String(percent()) })}
        title={t('browser.zoom.pill_tip', { percent: String(percent()) })}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={() => setOpen((v) => !v)}
        style={{
          ...buttonStyle,
          height: '24px',
          padding: '0 8px',
          'border-radius': '12px',
          'font-size': '11px',
          'font-variant-numeric': 'tabular-nums',
          'flex-shrink': '0',
          background: open() ? 'var(--accent-bg)' : 'var(--surface-2)',
          color: 'var(--accent-text)',
        }}
      >
        {percent()}%
      </button>
      <Show when={open()}>
        <ZoomPopover panelId={props.panelId} anchor={() => buttonRef} onClose={() => setOpen(false)} />
      </Show>
    </Show>
  );
};

const ZoomPopover: Component<{ panelId: string; anchor: () => HTMLElement | undefined; onClose: () => void }> = (props) => {
  let boxRef: HTMLDivElement | undefined;
  let resetRef: HTMLButtonElement | undefined;
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);
  const percent = () => zoomPercent(tabZoom(props.panelId));
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  function place() {
    const anchor = props.anchor();
    if (!boxRef || !anchor) return;
    const frame = anchor.closest<HTMLElement>('.astral-floating-panel');
    const p = placePopup({
      anchor: toRect(anchor.getBoundingClientRect()),
      size: { width: WIDTH, height: boxRef.getBoundingClientRect().height || boxRef.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }

  const fallbackPos = () => {
    const r = props.anchor()?.getBoundingClientRect();
    if (!r) return { left: 8, top: 8 };
    return { left: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)), top: r.bottom + 6 };
  };

  function close(restoreFocus: boolean) {
    props.onClose();
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus();
  }

  const onDocPointerDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    if (!target || boxRef?.contains(target) || props.anchor()?.contains(target)) return;
    close(false);
  };
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onDocKey, true);
  onCleanup(() => {
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKey, true);
  });

  return (
    <Portal>
      <div
        ref={(el) => {
          boxRef = el;
          requestAnimationFrame(() => {
            place();
            resetRef?.focus();
          });
        }}
        role="dialog"
        aria-modal="false"
        aria-label={t('browser.zoom.dialog')}
        data-zoom-popover={props.panelId}
        data-native-placing={placed() ? undefined : ''}
        style={{
          ...popupBoxStyle,
          left: `${(placed() ?? fallbackPos()).left}px`,
          top: `${(placed() ?? fallbackPos()).top}px`,
          visibility: placed() ? 'visible' : 'hidden',
          width: `${WIDTH}px`,
          padding: '8px',
          display: 'flex',
          'align-items': 'center',
          gap: '6px',
        }}
      >
        <button
          type="button"
          data-zoom-out
          aria-label={t('browser.zoom.out')}
          title={t('browser.zoom.out')}
          disabled={zoomPercent(ZOOM_MIN) >= percent()}
          onClick={() => void zoomTab(props.panelId, 'out')}
          style={buttonStyle}
        >
          −
        </button>
        <span
          data-zoom-percent
          aria-live="polite"
          style={{ flex: '1', 'text-align': 'center', 'font-size': '13px', color: 'var(--text-primary)', 'font-variant-numeric': 'tabular-nums' }}
        >
          {percent()}%
        </span>
        <button
          type="button"
          data-zoom-in
          aria-label={t('browser.zoom.in')}
          title={t('browser.zoom.in')}
          disabled={zoomPercent(ZOOM_MAX) <= percent()}
          onClick={() => void zoomTab(props.panelId, 'in')}
          style={buttonStyle}
        >
          +
        </button>
        <button
          ref={resetRef}
          type="button"
          data-zoom-reset
          aria-label={t('browser.zoom.reset_label')}
          onClick={() => void zoomTab(props.panelId, 'reset').then(() => close(true))}
          style={buttonStyle}
        >
          {t('browser.zoom.reset')}
        </button>
      </div>
    </Portal>
  );
};
