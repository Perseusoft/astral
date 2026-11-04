/**
 * DevTools drawer (GitHub #16): Chrome-style Network and Console for a browser
 * panel, docked at its bottom, whose history survives reloads.
 *
 * ## Layout versus the native webview
 *
 * A browser panel's page is a native webview drawn *above* the DOM, sized to
 * a placeholder div (`BrowserPanelBody`). The drawer is a flex sibling under
 * that placeholder's wrapper, so opening it or changing its height shrinks
 * the placeholder; its ResizeObserver resyncs the webview. Nothing here is
 * ever drawn under the page.
 *
 * Dragging the top edge upward would take the pointer over the webview, which
 * swallows the events. While a drag is in progress the panel's rect is
 * registered as a popup with `store/native-occlusion.ts`, so the webview steps
 * aside (its "paused" card shows) and comes back on release.
 *
 * ## Data
 *
 * `store/devtools-activity.ts` (watch / list / live events / clear) and the
 * pure rules in `lib/devtools.ts`. "Ask AI" goes through the same
 * `astral:submit-query` event as the Error Inbox.
 */

import { type Component, Match, Show, Switch, createMemo, createSignal, onCleanup } from 'solid-js';

import { t } from '../../i18n';
import type { ConsoleEntry, NavMark, NetRequest } from '../../lib/commands';
import { DEFAULT_SLOW_API_MS } from '../../lib/commands';
import { DEFAULT_NET_FILTER, buildConsolePrompt, buildCurl, buildRequestPrompt, consoleErrorCount, isErrorRequest, type NetFilter } from '../../lib/devtools';
import { isMac } from '../../lib/platform';
import { browserStore } from '../../store/browser';
import { devmcpEnabled, devmcpSettings } from '../../store/devmcp';
import {
  DRAWER_MIN_HEIGHT,
  activityLoading,
  activityOf,
  activityUnavailable,
  agentCanReach,
  clearActivity,
  closeDrawer,
  drawerHeight,
  isDrawerOpen,
  preserveLog,
  setDrawerHeight,
  setPreserveLog,
  toggleDrawer,
  watchError,
} from '../../store/devtools-activity';
import { nativeOcclusion } from '../../store/native-occlusion';
import { ConsoleView, type ConsoleFilter } from './devtools/ConsoleView';
import { NetworkView } from './devtools/NetworkView';
import { SMALL_BTN, TabStrip, copyText } from './devtools/shared';
import { askAstral } from './ErrorInbox';

/** Room always left for the page above the drawer. */
const MIN_PAGE_HEIGHT = 120;

type DrawerTab = 'network' | 'console';

/** `⌥⌘I` on a Mac, `Ctrl+Alt+I` elsewhere. */
export const devtoolsShortcutLabel = (): string => (isMac() ? '⌥⌘I' : 'Ctrl+Alt+I');

/** Does this key event mean "toggle the DevTools drawer"? */
export function isDevtoolsShortcut(e: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>): boolean {
  // `code`, not `key`: Option turns `i` into `ˆ` on a Mac keyboard.
  const isI = e.code === 'KeyI' || e.key.toLowerCase() === 'i';
  return isI && e.altKey && !e.shiftKey && (isMac() ? e.metaKey : e.ctrlKey || e.metaKey);
}

/* ── The toolbar button ───────────────────────────────────────────────────── */

/**
 * The browser toolbar's `<>` button: same look as its Back / Reload
 * neighbours, pressed while the drawer is open, with a red dot while the tab
 * has errors the drawer is not showing.
 */
export const DevtoolsButton: Component<{ tabId: string; disabled?: boolean }> = (props) => {
  const open = () => isDrawerOpen(props.tabId);
  const errors = createMemo(() => {
    const s = activityOf(props.tabId);
    return s.requests.filter(isErrorRequest).length + consoleErrorCount(s.entries);
  });
  const tip = () => t('devtools.button_tip', { shortcut: devtoolsShortcutLabel() });
  const [hover, setHover] = createSignal(false);
  return (
    <button
      type="button"
      data-devtools-button={props.tabId}
      aria-pressed={open() ? 'true' : 'false'}
      aria-label={tip()}
      title={tip()}
      disabled={props.disabled}
      onClick={() => toggleDrawer(props.tabId)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'relative',
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        width: '26px',
        height: '26px',
        'border-radius': '5px',
        border: `1px solid ${open() ? 'var(--accent)' : 'var(--border-subtle)'}`,
        background: open() ? 'var(--accent-bg)' : hover() && !props.disabled ? 'var(--surface-2)' : 'transparent',
        color: open() ? 'var(--accent-text)' : props.disabled ? 'var(--text-ghost)' : hover() ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        opacity: props.disabled ? '0.4' : '1',
        'flex-shrink': '0',
        transition: 'background 100ms, color 100ms',
      }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="16 18 22 12 16 6" />
        <polyline points="8 6 2 12 8 18" />
      </svg>
      <Show when={!open() && errors() > 0}>
        <span
          aria-hidden="true"
          data-devtools-button-dot
          style={{ position: 'absolute', top: '3px', right: '3px', width: '6px', height: '6px', 'border-radius': '50%', background: 'var(--red)', 'box-shadow': '0 0 0 1.5px var(--surface-1)' }}
        />
      </Show>
    </button>
  );
};

/* ── The drawer ───────────────────────────────────────────────────────────── */

export const DevtoolsDrawer: Component<{ tabId: string }> = (props) => {
  let rootRef: HTMLElement | undefined;
  const [tab, setTab] = createSignal<DrawerTab>('network');
  const [netFilter, setNetFilter] = createSignal<NetFilter>({ ...DEFAULT_NET_FILTER });
  const [consoleFilter, setConsoleFilter] = createSignal<ConsoleFilter>({ level: 'all', text: '' });
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [note, setNote] = createSignal<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [dragging, setDragging] = createSignal(false);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => noteTimer && clearTimeout(noteTimer));

  const state = () => activityOf(props.tabId);
  const slowMs = () => devmcpSettings()?.slowApiMs ?? DEFAULT_SLOW_API_MS;
  const filter = () => ({ ...netFilter(), slowMs: slowMs() });
  const netErrors = createMemo(() => state().requests.filter(isErrorRequest).length);
  const consoleErrors = createMemo(() => consoleErrorCount(state().entries));
  const idBase = () => `devtools-${props.tabId}`;
  /**
   * The tab id for MCP tool hints in prompts: only when an agent can actually
   * read this tab (Developer mode on and the tab in scope). With Developer
   * mode off the drawer still records, locally, and prompts carry no hints.
   */
  const mcpTab = () => (agentCanReach(props.tabId) ? props.tabId : null);

  function flash(text: string, tone: 'ok' | 'error') {
    setNote({ text, tone });
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setNote(null), 2_400);
  }

  async function copyCurl(r: NetRequest) {
    try {
      await copyText(buildCurl(r));
      flash(t('devtools.copied'), 'ok');
    } catch (error) {
      flash(t('devtools.copy_failed', { error: String(error) }), 'error');
    }
  }

  function askRequest(r: NetRequest, nav: NavMark | null) {
    askAstral(buildRequestPrompt(r, { nav, slowMs: slowMs(), mcpTabId: mcpTab() }));
  }

  function askEntry(e: ConsoleEntry, nav: NavMark | null, count: number) {
    askAstral(buildConsolePrompt(e, { nav, count, mcpTabId: mcpTab() }));
  }

  /* Height: the stored value, never leaving the page less than MIN_PAGE_HEIGHT. */
  const [maxHeight, setMaxHeight] = createSignal(Number.POSITIVE_INFINITY);
  /**
   * The page wrapper above and the drawer share the space between the
   * wrapper's top and the drawer's bottom; the drawer may take all of it but
   * MIN_PAGE_HEIGHT.
   */
  function measureMax() {
    const page = rootRef?.previousElementSibling as HTMLElement | null | undefined;
    if (!rootRef || !page) return;
    const room = rootRef.getBoundingClientRect().bottom - page.getBoundingClientRect().top;
    if (room > 0) setMaxHeight(Math.max(DRAWER_MIN_HEIGHT, room - MIN_PAGE_HEIGHT));
  }
  const height = () => Math.min(drawerHeight(), maxHeight());

  function onResizePointerDown(e: PointerEvent) {
    if (e.button !== 0 || !rootRef) return;
    e.preventDefault();
    e.stopPropagation();
    measureMax();
    const startY = e.clientY;
    const startH = rootRef.getBoundingClientRect().height || height();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture?.(e.pointerId);
    // Keep the webview out of the way while the pointer may cross it.
    const frame = rootRef.closest<HTMLElement>('.astral-floating-panel') ?? rootRef.parentElement;
    const coverId = `devtools-resize:${props.tabId}`;
    if (frame) {
      const b = frame.getBoundingClientRect();
      nativeOcclusion.coverPopup(coverId, { x: b.left, y: b.top, w: b.width, h: b.height });
    }
    setDragging(true);
    const move = (ev: PointerEvent) => setDrawerHeight(Math.min(maxHeight(), startH + (startY - ev.clientY)), false);
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      nativeOcclusion.uncoverPopup(coverId);
      setDragging(false);
      setDrawerHeight(height(), true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  function onResizeKeyDown(e: KeyboardEvent) {
    const step = e.shiftKey ? 64 : 16;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    measureMax();
    setDrawerHeight(Math.min(maxHeight(), height() + (e.key === 'ArrowUp' ? step : -step)));
  }

  onCleanup(() => nativeOcclusion.uncoverPopup(`devtools-resize:${props.tabId}`));

  return (
    <section
      ref={(el) => {
        rootRef = el;
        requestAnimationFrame(() => measureMax());
        if (typeof ResizeObserver !== 'undefined' && el.parentElement) {
          const ro = new ResizeObserver(() => measureMax());
          ro.observe(el.parentElement);
          onCleanup(() => ro.disconnect());
        }
      }}
      role="region"
      aria-label={t('devtools.region')}
      data-devtools-drawer={props.tabId}
      data-dragging={dragging() ? 'true' : undefined}
      style={{
        position: 'relative',
        height: `${height()}px`,
        'flex-shrink': '0',
        display: 'flex',
        'flex-direction': 'column',
        'min-height': '0',
        background: 'var(--panel-bg)',
        'border-top': '1px solid var(--border-default)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Top edge: drag (or ↑/↓ when focused) to resize. */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('devtools.resize')}
        aria-valuenow={Math.round(height())}
        aria-valuemin={DRAWER_MIN_HEIGHT}
        tabindex="0"
        data-devtools-resize
        title={t('devtools.resize')}
        onPointerDown={onResizePointerDown}
        onKeyDown={onResizeKeyDown}
        style={{ position: 'absolute', top: '-3px', left: '0', right: '0', height: '7px', cursor: 'ns-resize', 'z-index': '2', 'touch-action': 'none' }}
      />

      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', padding: '0 6px 0 4px', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
        <TabStrip<DrawerTab>
          idBase={idBase()}
          label={t('devtools.tabs_label')}
          active={tab()}
          onSelect={setTab}
          tabs={[
            { key: 'network', label: t('devtools.tab.network'), badge: netErrors(), badgeLabel: t('devtools.tab_errors', { n: String(netErrors()) }) },
            { key: 'console', label: t('devtools.tab.console'), badge: consoleErrors(), badgeLabel: t('devtools.tab_errors', { n: String(consoleErrors()) }) },
          ]}
        />
        <span style={{ flex: '1' }} />
        <span role="status" data-devtools-note={note()?.tone} style={{ 'font-size': '10.5px', color: note()?.tone === 'error' ? 'var(--red)' : 'var(--green)', 'white-space': 'nowrap' }}>
          {note()?.text ?? ''}
        </span>
        <Show when={activityLoading(props.tabId)}>
          <span style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('common.loading')}</span>
        </Show>
        <button
          type="button"
          data-devtools-native
          title={t('devtools.native_tip')}
          onClick={() => void browserStore.toggleDevtools(props.tabId)}
          style={{ ...SMALL_BTN, border: '1px solid transparent', color: 'var(--text-muted)' }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          {isMac() ? t('devtools.native_safari') : t('devtools.native')}
        </button>
        <button
          type="button"
          data-devtools-close
          aria-label={t('devtools.close')}
          title={`${t('devtools.close')} (${devtoolsShortcutLabel()})`}
          onClick={() => closeDrawer(props.tabId)}
          style={{ ...SMALL_BTN, border: 'none', padding: '2px 5px' }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <Show when={!activityUnavailable() && !devmcpEnabled()}>
        <div data-devtools-devmode-off role="note" style={{ padding: '3px 10px', 'font-size': '10px', color: 'var(--text-muted)', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
          {t('devtools.devmode_off')}
        </div>
      </Show>
      <Show when={!activityUnavailable() && watchError(props.tabId)}>
        {(err) => (
          <div data-devtools-watch-error role="alert" style={{ padding: '6px 10px', 'font-size': '10.5px', color: 'var(--red)', background: 'var(--surface-1)', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
            {t('devtools.watch_failed', { error: err() })}
          </div>
        )}
      </Show>
      <Show when={activityUnavailable()}>
        <div data-devtools-unavailable role="note" style={{ padding: '6px 10px', 'font-size': '10.5px', color: 'var(--text-secondary)', background: 'var(--surface-1)', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
          {t('devtools.unavailable')}
        </div>
      </Show>

      <div role="tabpanel" id={`${idBase()}-panel-${tab()}`} aria-labelledby={`${idBase()}-tab-${tab()}`} style={{ flex: '1', 'min-height': '0' }}>
        <Switch>
          <Match when={tab() === 'network'}>
            <NetworkView
              tabId={props.tabId}
              state={state}
              filter={filter}
              setFilter={(next) => setNetFilter(next)}
              preserve={preserveLog}
              setPreserve={setPreserveLog}
              selectedId={selectedId}
              setSelectedId={setSelectedId}
              onClear={() => {
                setSelectedId(null);
                void clearActivity(props.tabId, 'network');
              }}
              onCopyCurl={(r) => void copyCurl(r)}
              onAsk={askRequest}
            />
          </Match>
          <Match when={tab() === 'console'}>
            <ConsoleView
              tabId={props.tabId}
              state={state}
              filter={consoleFilter}
              setFilter={setConsoleFilter}
              preserve={preserveLog}
              setPreserve={setPreserveLog}
              onClear={() => void clearActivity(props.tabId, 'console')}
              onAsk={askEntry}
            />
          </Match>
        </Switch>
      </div>
    </section>
  );
};

export default DevtoolsDrawer;
