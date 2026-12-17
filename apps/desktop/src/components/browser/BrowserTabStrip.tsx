import { type Component, For, Show, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import { browserStore, useBrowserBlocker } from '../../store/browser';
import { activateTab, closeOtherTabs, closeTab, newTab, reorderTab, splitTab, tabMeta, tabUrl, tooltipFor } from '../../store/browser-tabs';
import { Favicon } from './Favicon';
import { dropIndexAt, isTornOff, type BrowserTabEntry } from '../../lib/browser-tabs';
import { canvasOrigin } from '../../lib/canvas-bounds';

/**
 * The tabs of a browser panel (#214), drawn under the panel header when the
 * panel has two or more (a one-tab panel shows only its "+" in the toolbar).
 *
 * Click shows a tab, middle-click or × closes it, dragging along the strip
 * reorders, dragging it out of the strip (past `TAB_TEAR_OFF_PX`) gives it a
 * panel of its own where it is released. The context menu has "Move to new
 * panel" and "Close other tabs". Tabs shrink to `MIN_TAB` and then the strip
 * scrolls, so a narrow panel keeps every tab reachable.
 *
 * Dragging relies on the main window keeping the mouse while a button is held
 * (macOS sends a drag's events to the view it started in), so the release is
 * seen even over a page's native webview.
 */

const MIN_TAB = 72;
const MAX_TAB = 200;
/** Pixels of travel before a press on a tab becomes a drag. */
const DRAG_SLOP = 4;

function hostOf(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** What a tab is called: the page's title, else its host, else "New Tab". */
export function tabTitle(tabId: string): string {
  return browserStore.title(tabId) ?? (hostOf(tabUrl(tabId)) || t('browser.new_tab'));
}

/** The fallback mark of a site without a favicon: its initial on a colour hashed from the host. */
const Monogram: Component<{ tabId: string; private: boolean }> = (props) => {
  const host = () => hostOf(tabUrl(props.tabId));
  const color = () => {
    if (props.private) return 'var(--private)';
    const s = host();
    let hash = 0;
    for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
    return s ? `hsl(${Math.abs(hash) % 360}, 55%, 48%)` : 'var(--text-ghost)';
  };
  return (
    <span
      aria-hidden="true"
      style={{
        width: '14px', height: '14px', 'border-radius': '4px', 'flex-shrink': '0',
        background: color(), color: '#fff', 'font-size': '9px', 'font-weight': '700',
        display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
      }}
    >
      {(host()[0] ?? '').toUpperCase()}
    </span>
  );
};

export const BrowserTabStrip: Component<{
  panelId: string;
  tabs: readonly BrowserTabEntry[];
  activeId: string;
  private?: boolean;
}> = (props) => {
  let stripRef: HTMLDivElement | undefined;
  const [drag, setDrag] = createSignal<{ tabId: string; index: number; torn: boolean } | null>(null);
  const [menu, setMenu] = createSignal<{ tabId: string; x: number; y: number } | null>(null);
  // The menu can open over the page: masked out of it where the platform can,
  // otherwise the webviews step aside while it is open.
  useBrowserBlocker(`tab-menu:${props.panelId}`, () => menu() !== null, { maskable: true });

  let stopDrag: (() => void) | null = null;
  onCleanup(() => stopDrag?.());

  const tabBoxes = (except: string) =>
    stripRef
      ? [...stripRef.querySelectorAll<HTMLElement>('[data-browser-tab]')]
          .filter((el) => el.dataset.browserTab !== except)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, width: r.width };
          })
      : [];

  function onTabMouseDown(e: MouseEvent, tabId: string) {
    if (e.button === 1) {
      // Middle button: no autoscroll; the close happens on release (auxclick).
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('[data-browser-tab-close]')) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const onMove = (ev: MouseEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_SLOP) return;
      dragging = true;
      const rect = stripRef?.getBoundingClientRect();
      const torn = rect ? isTornOff(ev.clientY, rect) : false;
      setDrag({ tabId, index: dropIndexAt(ev.clientX, tabBoxes(tabId)), torn });
    };
    const onUp = (ev: MouseEvent) => {
      stop();
      const d = drag();
      setDrag(null);
      if (!dragging || !d) {
        activateTab(tabId);
        return;
      }
      if (d.torn) {
        const origin = canvasOrigin();
        splitTab(tabId, { x: ev.clientX - origin.x, y: ev.clientY - origin.y });
      } else {
        reorderTab(tabId, d.index);
      }
    };
    const stop = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      stopDrag = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    stopDrag = stop;
  }

  /** Where the drop marker goes: the left edge of the tab the dragged one would land before. */
  const markerLeft = (): number | null => {
    const d = drag();
    if (!d || d.torn || !stripRef) return null;
    const boxes = tabBoxes(d.tabId);
    const origin = stripRef.getBoundingClientRect().left - stripRef.scrollLeft;
    const at = boxes[d.index];
    const last = boxes[boxes.length - 1];
    const x = at ? at.left : last ? last.left + last.width : 0;
    return x - origin;
  };

  const menuItem = (label: string, attr: string, run: (tabId: string) => void, disabled = false) => (
    <button
      type="button"
      role="menuitem"
      data-tab-menu-item={attr}
      disabled={disabled}
      onClick={() => {
        const id = menu()?.tabId;
        setMenu(null);
        if (id) run(id);
      }}
      style={{
        display: 'block', width: '100%', 'text-align': 'left', padding: '6px 10px',
        background: 'none', border: 'none', 'border-radius': '6px', font: 'inherit',
        'font-size': 'var(--font-small)', color: disabled ? 'var(--text-ghost)' : 'var(--text-primary)',
        cursor: disabled ? 'default' : 'pointer',
      }}
      onMouseEnter={(e) => { if (!disabled) e.currentTarget.style.background = 'var(--surface-2)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
    >
      {label}
    </button>
  );

  const onDocPointerDown = (e: PointerEvent) => {
    if (menu() && !(e.target as HTMLElement | null)?.closest('[data-browser-tab-menu]')) setMenu(null);
  };
  const onDocKey = (e: KeyboardEvent) => {
    if (menu() && e.key === 'Escape') setMenu(null);
  };
  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('keydown', onDocKey);
  onCleanup(() => {
    document.removeEventListener('pointerdown', onDocPointerDown);
    document.removeEventListener('keydown', onDocKey);
  });

  return (
    <div
      data-browser-tabstrip={props.panelId}
      data-tip-side="above"
      style={{
        position: 'relative', display: 'flex', 'align-items': 'flex-end', 'flex-shrink': '0',
        height: '32px', padding: '0 4px 0 6px', gap: '2px',
        background: props.private ? 'var(--private-bg)' : 'var(--surface-1)',
        'border-bottom': `1px solid ${props.private ? 'var(--private-border)' : 'var(--border-subtle)'}`,
        outline: drag()?.torn ? '1px dashed var(--accent)' : 'none',
        'outline-offset': '-2px',
      }}
    >
      <div
        ref={stripRef}
        role="tablist"
        aria-label={t('browser.tabs.strip')}
        style={{
          position: 'relative', display: 'flex', 'align-items': 'flex-end', gap: '2px',
          flex: '0 1 auto', 'min-width': '0', height: '100%', 'overflow-x': 'auto', 'overflow-y': 'hidden',
          'scrollbar-width': 'none',
        }}
      >
        <For each={props.tabs}>
          {(tab) => {
            const active = () => tab.id === props.activeId;
            const title = () => tabTitle(tab.id);
            return (
              <div
                data-browser-tab={tab.id}
                data-active={active() ? 'true' : undefined}
                data-dragging={drag()?.tabId === tab.id ? 'true' : undefined}
                role="tab"
                tabIndex={active() ? 0 : -1}
                aria-selected={active()}
                title={[t('browser.tabs.drag_tip', { title: title() }), ...tooltipFor(title(), hostOf(tabUrl(tab.id)) || null, tabMeta(tab.id)?.description).split('\n').slice(1)].join('\n')}
                onMouseDown={(e) => onTabMouseDown(e, tab.id)}
                onAuxClick={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    activateTab(tab.id);
                  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    const at = props.tabs.findIndex((x) => x.id === tab.id);
                    const next = props.tabs[(at + (e.key === 'ArrowRight' ? 1 : -1) + props.tabs.length) % props.tabs.length];
                    if (next) {
                      activateTab(next.id);
                      requestAnimationFrame(() => stripRef?.querySelector<HTMLElement>(`[data-browser-tab="${next.id}"]`)?.focus());
                    }
                  }
                }}
                style={{
                  display: 'flex', 'align-items': 'center', gap: '6px',
                  flex: `1 1 ${MAX_TAB}px`, 'min-width': `${MIN_TAB}px`, 'max-width': `${MAX_TAB}px`,
                  height: '27px', padding: '0 4px 0 8px', 'box-sizing': 'border-box',
                  'border-radius': '7px 7px 0 0',
                  background: active() ? 'var(--surface-2)' : 'transparent',
                  border: `1px solid ${active() ? (props.private ? 'var(--private-border)' : 'var(--border-default)') : 'transparent'}`,
                  'border-bottom': 'none',
                  color: active() ? 'var(--text-primary)' : 'var(--text-secondary)',
                  cursor: 'default', 'user-select': 'none',
                  opacity: drag()?.tabId === tab.id ? '0.55' : '1',
                  outline: 'none',
                }}
              >
                <Favicon src={tabMeta(tab.id)?.favicon} size={14} fallback={<Monogram tabId={tab.id} private={!!props.private} />} />
                <span style={{
                  flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
                  'font-size': 'var(--font-caption)', 'font-weight': active() ? '600' : '400',
                }}>
                  {title()}
                </span>
                <Show when={browserStore.getPanel(tab.id)?.isLoading}>
                  <span class="browser-spinner" style={{ 'flex-shrink': '0', transform: 'scale(0.75)' }} />
                </Show>
                <button
                  type="button"
                  data-browser-tab-close={tab.id}
                  aria-label={t('browser.tabs.close_named', { title: title() })}
                  title={t('browser.tabs.close')}
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  style={{
                    width: '18px', height: '18px', 'flex-shrink': '0', padding: '0', border: 'none',
                    'border-radius': '4px', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer',
                    display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-3, rgba(127,127,127,0.18))'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            );
          }}
        </For>
        <Show when={markerLeft() !== null}>
          <span
            data-browser-tab-marker
            aria-hidden="true"
            style={{
              position: 'absolute', top: '6px', bottom: '2px', width: '2px', 'border-radius': '1px',
              left: `${markerLeft()! - 1}px`, background: 'var(--accent)', 'pointer-events': 'none',
            }}
          />
        </Show>
      </div>
      <button
        type="button"
        data-browser-tab-new={props.panelId}
        aria-label={t('browser.tabs.new')}
        title={t('browser.tabs.new_tip')}
        onClick={() => newTab(props.panelId)}
        style={{
          width: '24px', height: '24px', 'margin-bottom': '2px', 'flex-shrink': '0', padding: '0',
          border: 'none', 'border-radius': '6px', background: 'transparent', color: 'var(--text-secondary)',
          cursor: 'pointer', display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
        }}
        onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-2)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      <Show when={menu()}>
        {(m) => (
          <Portal>
            <div
              data-browser-tab-menu={m().tabId}
              data-native-shell
              role="menu"
              aria-label={t('browser.tabs.menu')}
              style={{
                position: 'fixed',
                left: `${Math.max(8, Math.min(m().x, window.innerWidth - 208))}px`,
                top: `${Math.max(8, Math.min(m().y, window.innerHeight - 130))}px`,
                width: '200px', padding: '4px', 'z-index': '10000',
                background: 'var(--panel-bg)', 'backdrop-filter': 'var(--panel-blur)',
                border: '1px solid var(--border-default)', 'border-radius': '10px',
                'box-shadow': '0 12px 40px rgba(0,0,0,0.5)',
              }}
            >
              {menuItem(t('browser.tabs.move_to_panel'), 'split', (id) => splitTab(id), props.tabs.length < 2)}
              {menuItem(t('browser.tabs.close_others'), 'close-others', (id) => closeOtherTabs(id), props.tabs.length < 2)}
              {menuItem(t('browser.tabs.close'), 'close', (id) => closeTab(id))}
            </div>
          </Portal>
        )}
      </Show>
    </div>
  );
};
