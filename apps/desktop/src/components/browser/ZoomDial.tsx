/**
 * Page zoom dial (#105, #156): a chip in a browser panel's header that always
 * shows the zoom percentage once a page is loaded. Drag it sideways to scrub
 * (it snaps to the steps Cmd/Ctrl +/- use), click to go back to 100%, use the
 * arrow keys when it is focused. It flashes when a keyboard shortcut zoomed the
 * page. The per-site memory is `store/browser-zoom.ts`'s; nothing here is a popup.
 */

import { type Component, createEffect, createSignal, on, onCleanup } from 'solid-js';
import { t } from '../../i18n';
import { ZOOM_MAX, ZOOM_MIN, zoomFromDrag, zoomPercent } from '../../lib/browser-zoom';
import { setTabZoom, tabZoom, zoomPulse, zoomTab } from '../../store/browser-zoom';

/** Horizontal movement under this is a click, not a drag. */
const DRAG_THRESHOLD_PX = 4;
const FLASH_MS = 700;

export const ZoomDial: Component<{ panelId: string }> = (props) => {
  const [flashing, setFlashing] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  const percent = () => zoomPercent(tabZoom(props.panelId));
  const zoomed = () => percent() !== 100;

  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(on(() => zoomPulse(props.panelId), (n, prev) => {
    if (prev === undefined || n === prev) return; // not on mount
    setFlashing(true);
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => setFlashing(false), FLASH_MS);
  }));

  let stopDrag: (() => void) | undefined;
  onCleanup(() => {
    stopDrag?.();
    if (flashTimer) clearTimeout(flashTimer);
  });

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const startFactor = tabZoom(props.panelId);
    let moved = false;
    const onMove = (m: PointerEvent) => {
      const dx = m.clientX - startX;
      if (!moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      moved = true;
      setDragging(true);
      const next = zoomFromDrag(startFactor, dx);
      if (next !== tabZoom(props.panelId)) void setTabZoom(props.panelId, next);
    };
    const onUp = () => {
      stopDrag?.();
      // A press that never became a drag is a click: back to 100%.
      if (!moved) void zoomTab(props.panelId, 'reset');
      setDragging(false);
    };
    stopDrag = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      stopDrag = undefined;
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') void zoomTab(props.panelId, 'in');
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') void zoomTab(props.panelId, 'out');
    else if (e.key === 'Home' || e.key === 'Enter' || e.key === ' ') void zoomTab(props.panelId, 'reset');
    else return;
    e.preventDefault();
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      data-zoom-dial={props.panelId}
      data-zoomed={zoomed() ? '' : undefined}
      data-flash={flashing() ? '' : undefined}
      aria-label={t('browser.zoom.dial_label')}
      aria-valuemin={zoomPercent(ZOOM_MIN)}
      aria-valuemax={zoomPercent(ZOOM_MAX)}
      aria-valuenow={percent()}
      aria-valuetext={`${percent()}%`}
      title={t('browser.zoom.dial_tip', { percent: String(percent()) })}
      onMouseDown={(e: MouseEvent) => e.stopPropagation()}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      class="astral-zoom-dial"
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        'justify-content': 'center',
        height: '24px',
        'min-width': '46px',
        padding: '0 8px',
        'border-radius': '12px',
        'flex-shrink': '0',
        'font-size': '11px',
        'font-variant-numeric': 'tabular-nums',
        'user-select': 'none',
        'touch-action': 'none',
        cursor: dragging() ? 'grabbing' : 'ew-resize',
        // At 100 % the dial stays, but quiet: no fill, a ghost label.
        background: zoomed() ? 'var(--accent-bg)' : 'transparent',
        color: zoomed() ? 'var(--accent-text)' : 'var(--text-ghost)',
        border: `1px solid ${zoomed() ? 'var(--accent)' : 'var(--border-subtle)'}`,
      }}
    >
      {percent()}%
    </div>
  );
};
