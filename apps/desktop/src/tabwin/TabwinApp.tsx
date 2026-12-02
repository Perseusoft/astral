/**
 * The chrome bar of a tab window (#165): the document of the strip Rust draws
 * at the top of a detached panel's window or an MCP agent's window, with the
 * page itself as a child webview below it. The commands and events it uses are
 * the contract documented in `src-tauri/src/tabwin/mod.rs` and
 * `docs/Astral_Developer.md`.
 *
 * What it shows, always: the address, back/forward/reload, whether the tab is
 * shared with AI (and a switch for it), the page zoom. For an agent window: a
 * banner naming the agent and its project, and a strip of its tabs with close
 * buttons. For a detached window: "Return to canvas". Find in page is on
 * Cmd/Ctrl+F or its button.
 *
 * ## What it does not reuse from the main window, and why
 *
 * `FindStrip`, `ZoomDial` and `store/browser-find.ts` / `browser-zoom.ts` are
 * tied to the canvas: they key on a panel in `dataStore`, and the stores import
 * `store/browser.ts`, whose `browser:page-loaded` listener would record every
 * visit a second time from this window. This window uses their pure rules
 * (`lib/browser-find.ts`, `lib/browser-zoom.ts`, which keep the per-site zoom in
 * the same `localStorage` key) and the same Rust commands, with its own small
 * state. The bar is one row (two with find open), not the strip with a match list.
 *
 * ## Height
 *
 * Rust lays the page out below the bar, so the bar's measured height is sent
 * with `tabwin_set_chrome_height` whenever it changes (find opens, the banner
 * appears). The root is therefore as tall as its content, never `100vh`.
 */
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { t } from '../i18n';
import {
  browserFind, browserFindClear, browserFindGo, browserTabSetZoom, type FindResult,
} from '../lib/commands';
import { counterParts, findActionForKey } from '../lib/browser-find';
import { isReloadAction, reloadActionForKey } from '../lib/browser-reload';
import { loadZoomFor, saveZoomFor, stepZoom, zoomActionForKey, zoomPercent, type ZoomAction } from '../lib/browser-zoom';
import { POLL_MS, activeTabOf, normalizeAddress, tabLabel } from './chrome-logic';
import { TABWIN_STATE_EVENT, type TabWinNavAction, type TabWinState } from './types';

/** The AI accent, as `DevMcpPanelChrome` paints it. */
const AGENT = '#8b5cf6';
const FIND_DEBOUNCE_MS = 150;

const iconButton = {
  display: 'inline-flex',
  'align-items': 'center',
  'justify-content': 'center',
  width: '28px',
  height: '28px',
  'flex-shrink': '0',
  padding: '0',
  background: 'transparent',
  border: 'none',
  'border-radius': 'var(--radius-sm)',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-family': 'inherit',
} as const;

const svg = {
  width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
} as const;

export default function TabwinApp() {
  const [state, setState] = createSignal<TabWinState | null>(null);
  const active = createMemo(() => activeTabOf(state()));
  const isAgent = () => state()?.kind === 'agent';

  // Address field: shows the page's address until the user edits it.
  const [draft, setDraft] = createSignal<string | null>(null);
  const address = () => draft() ?? active()?.url ?? '';

  // Zoom of the active tab, per site (the canvas's `localStorage` key).
  const [zoom, setZoom] = createSignal(1);

  // Find in page.
  const [findOpen, setFindOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');
  const [result, setResult] = createSignal<FindResult | null>(null);
  let findInput: HTMLInputElement | undefined;
  let findTimer: ReturnType<typeof setTimeout> | undefined;
  let findSeq = 0;

  let root: HTMLDivElement | undefined;

  const refresh = async () => {
    try {
      setState(await invoke<TabWinState>('tabwin_info'));
    } catch {
      /* the window is closing */
    }
  };

  const nav = (action: TabWinNavAction, url?: string) => {
    const tabId = active()?.tabId;
    if (tabId) void invoke('tabwin_nav', { tabId, action, url });
  };

  function submitAddress() {
    const text = draft();
    setDraft(null);
    if (text === null || text.trim() === '' || text === active()?.url) return;
    nav('navigate', normalizeAddress(text));
  }

  /* ── Find ─────────────────────────────────────────────────────────── */

  async function runFind() {
    const tabId = active()?.tabId;
    const q = query();
    if (!tabId) return;
    const seq = ++findSeq;
    try {
      const r = await browserFind(tabId, q, {});
      if (seq === findSeq && findOpen()) setResult(q ? r : null);
    } catch (e) {
      console.warn('[tabwin] find failed:', e);
      if (seq === findSeq) setResult(null);
    }
  }

  function onQuery(value: string) {
    setQuery(value);
    if (findTimer) clearTimeout(findTimer);
    if (value === '') void runFind();
    else findTimer = setTimeout(() => void runFind(), FIND_DEBOUNCE_MS);
  }

  async function findMove(target: 'next' | 'prev') {
    const tabId = active()?.tabId;
    const r = result();
    if (!tabId || !r || r.count === 0) return;
    try {
      const move = await browserFindGo(tabId, target);
      if (move.count !== r.count) void runFind();
      else setResult({ ...r, current: move.current, count: move.count });
    } catch (e) {
      console.warn('[tabwin] find go failed:', e);
    }
  }

  function openFind() {
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInput?.focus();
      findInput?.select();
    });
    if (query()) void runFind();
  }

  function closeFind() {
    if (!findOpen()) return;
    if (findTimer) clearTimeout(findTimer);
    findSeq++;
    setFindOpen(false);
    setResult(null);
    const tabId = active()?.tabId;
    if (tabId) void browserFindClear(tabId).catch((e) => console.warn('[tabwin] find clear failed:', e));
  }

  /* ── Zoom ─────────────────────────────────────────────────────────── */

  async function applyZoom(factor: number) {
    const tab = active();
    if (!tab) return;
    try {
      const applied = await browserTabSetZoom(tab.tabId, factor);
      setZoom(applied);
      saveZoomFor(tab.url, applied);
    } catch (e) {
      console.warn('[tabwin] zoom failed:', e);
    }
  }

  // A tab or a site change brings that site's remembered zoom.
  createEffect(on(() => `${active()?.tabId ?? ''}|${(() => { try { return new URL(active()?.url ?? '').origin; } catch { return ''; } })()}`, () => {
    const tab = active();
    if (!tab) return;
    const wanted = loadZoomFor(tab.url);
    if (Math.abs(wanted - zoom()) > 0.001) void applyZoom(wanted);
  }, { defer: true }));

  // A different tab: the search belongs to the previous page.
  createEffect(on(() => active()?.tabId, () => {
    if (findOpen()) void runFind();
  }, { defer: true }));

  function doFind(action: 'open' | 'next' | 'prev'): boolean {
    if (action === 'open') {
      openFind();
      return true;
    }
    if (findOpen()) {
      void findMove(action);
      return true;
    }
    return false;
  }

  function doZoom(action: ZoomAction) {
    void applyZoom(stepZoom(zoom(), action));
  }

  function onKeyDown(e: KeyboardEvent) {
    const find = findActionForKey(e);
    if (find && doFind(find)) {
      e.preventDefault();
      return;
    }
    const r = reloadActionForKey(e);
    if (r) {
      e.preventDefault();
      nav(r === 'hard' ? 'hardReload' : 'reload');
      return;
    }
    const z = zoomActionForKey(e);
    if (z) {
      e.preventDefault();
      doZoom(z);
      return;
    }
    if (e.key === 'Escape' && findOpen()) closeFind();
  }

  /* ── Height of the bar ────────────────────────────────────────────── */

  let sentHeight = 0;
  function reportHeight() {
    const h = Math.round(root?.getBoundingClientRect().height ?? 0);
    if (h < 16 || h === sentHeight) return;
    sentHeight = h;
    void invoke('tabwin_set_chrome_height', { height: h }).catch((e) => console.warn('[tabwin] chrome height failed:', e));
  }

  onMount(() => {
    void refresh();
    // A single-page app changes its address without a page load, so no event
    // says so: read it every second, and only while the window is showing.
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('keydown', onKeyDown);

    let observer: ResizeObserver | undefined;
    if (root && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(reportHeight);
      observer.observe(root);
    }
    requestAnimationFrame(reportHeight);

    let unlisten: (() => void) | undefined;
    let gone = false;
    void listen<TabWinState>(TABWIN_STATE_EVENT, (e) => setState(e.payload)).then((fn) => {
      if (gone) fn();
      else unlisten = fn;
    });
    // The native menu accelerators (Cmd+F/G, Cmd +/-/0) arrive here when the
    // page webview, not this bar, has the focus.
    const menuUnlisten: Array<() => void> = [];
    const track = (p: Promise<() => void>) => {
      void p.then((fn) => {
        if (gone) fn();
        else menuUnlisten.push(fn);
      });
    };
    track(listen<{ action: string }>('browser:find-shortcut', (e) => {
      const a = e.payload?.action;
      if (a === 'open' || a === 'next' || a === 'prev') doFind(a);
    }));
    track(listen<{ action: string }>('browser:zoom-shortcut', (e) => {
      const a = e.payload?.action;
      if (a === 'in' || a === 'out' || a === 'reset') doZoom(a);
    }));
    track(listen<{ action: string }>('browser:reload-shortcut', (e) => {
      const a = e.payload?.action;
      if (isReloadAction(a)) nav(a === 'hard' ? 'hardReload' : 'reload');
    }));
    onCleanup(() => {
      gone = true;
      menuUnlisten.forEach((fn) => fn());
      clearInterval(timer);
      if (findTimer) clearTimeout(findTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('keydown', onKeyDown);
      observer?.disconnect();
      unlisten?.();
    });
  });

  // The banner or the tab strip appearing changes the height without a resize of the window.
  createEffect(on(() => [state()?.kind, findOpen()], () => requestAnimationFrame(reportHeight), { defer: true }));

  const sharedNow = () => active()?.shared === true;
  const parts = () => counterParts(result()?.count ?? 0, result()?.current ?? -1);
  const zoomed = () => zoomPercent(zoom()) !== 100;

  return (
    <div
      ref={root}
      data-tabwin-chrome
      data-kind={state()?.kind ?? 'loading'}
      style={{
        display: 'flex', 'flex-direction': 'column', background: 'var(--surface-1)', color: 'var(--text-primary)',
        'font-family': 'var(--font-sans)', 'font-size': 'var(--font-ui)', 'user-select': 'none',
        'border-bottom': '1px solid var(--border-default)',
      }}
    >
      {/* Agent banner: whose window this is. */}
      <Show when={isAgent()}>
        <div
          data-tabwin-banner
          style={{
            display: 'flex', 'align-items': 'center', gap: '8px', height: '26px', padding: '0 12px',
            background: `${AGENT}1a`, color: AGENT, 'font-size': 'var(--font-caption)', 'font-weight': '600',
            'border-bottom': `1px solid ${AGENT}33`,
          }}
        >
          <svg {...svg} width="12" height="12">
            <rect x="4" y="8" width="16" height="12" rx="3" />
            <path d="M12 8V4M8 14h.01M16 14h.01" />
          </svg>
          <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {state()?.project
              ? t('tabwin.agent_banner_project', { agent: state()?.client ?? t('tabwin.agent_fallback'), project: state()!.project! })
              : t('tabwin.agent_banner', { agent: state()?.client ?? t('tabwin.agent_fallback') })}
          </span>
        </div>
        {/* The agent's tabs, one visible at a time. */}
        <div
          role="tablist"
          aria-label={t('tabwin.tabs')}
          data-tabwin-tabs
          style={{ display: 'flex', gap: '4px', padding: '6px 8px 0', 'overflow-x': 'auto', 'border-bottom': '1px solid var(--border-subtle)' }}
        >
          <For each={state()?.tabs ?? []}>
            {(tab) => (
              <div
                data-tabwin-tab={tab.tabId}
                data-active={tab.active ? 'true' : undefined}
                style={{
                  display: 'flex', 'align-items': 'center', gap: '2px', 'max-width': '200px', 'min-width': '80px', height: '28px',
                  background: tab.active ? 'var(--surface-2)' : 'transparent',
                  border: `1px solid ${tab.active ? 'var(--border-default)' : 'transparent'}`, 'border-bottom': 'none',
                  'border-radius': 'var(--radius-sm) var(--radius-sm) 0 0', 'flex-shrink': '0',
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab.active}
                  title={tab.url}
                  onClick={() => void invoke('tabwin_activate_tab', { tabId: tab.tabId })}
                  style={{
                    flex: '1', 'min-width': '0', height: '100%', padding: '0 4px 0 10px', background: 'none', border: 'none',
                    color: tab.active ? 'var(--text-primary)' : 'var(--text-secondary)', 'font-family': 'inherit',
                    'font-size': 'var(--font-small)', 'text-align': 'left', cursor: 'pointer',
                    overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap',
                  }}
                >
                  {tabLabel(tab, t('tabwin.untitled'))}
                </button>
                <button
                  type="button"
                  data-tabwin-close={tab.tabId}
                  aria-label={t('tabwin.close_tab')}
                  title={t('tabwin.close_tab')}
                  onClick={() => void invoke('tabwin_close_tab', { tabId: tab.tabId })}
                  style={{ ...iconButton, width: '20px', height: '20px', 'margin-right': '4px', color: 'var(--text-muted)' }}
                >
                  <svg {...svg} width="10" height="10"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      {/* The bar. */}
      <div style={{ display: 'flex', 'align-items': 'center', gap: '4px', height: '44px', padding: '0 8px', 'box-sizing': 'border-box' }}>
        <button type="button" data-tabwin-back aria-label={t('tabwin.back')} title={t('tabwin.back')} onClick={() => nav('back')} style={iconButton}>
          <svg {...svg}><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <button type="button" data-tabwin-forward aria-label={t('tabwin.forward')} title={t('tabwin.forward')} onClick={() => nav('forward')} style={iconButton}>
          <svg {...svg}><path d="m9 18 6-6-6-6" /></svg>
        </button>
        <button type="button" data-tabwin-reload aria-label={t('tabwin.reload')} title={t('tabwin.reload')} onClick={() => nav('reload')} style={iconButton}>
          <svg {...svg}><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" /></svg>
        </button>
        <input
          data-tabwin-address
          type="text"
          spellcheck={false}
          autocomplete="off"
          aria-label={t('tabwin.address')}
          placeholder={t('tabwin.address_hint')}
          value={address()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitAddress();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setDraft(null);
              e.currentTarget.blur();
            }
          }}
          onBlur={() => setDraft(null)}
          style={{
            flex: '1', 'min-width': '0', height: '28px', padding: '0 10px', background: 'var(--input-bg-rest)',
            border: '1px solid var(--input-border-rest)', 'border-radius': 'var(--radius-sm)', color: 'var(--text-primary)',
            'font-family': 'inherit', 'font-size': 'var(--font-small)', 'user-select': 'text', outline: 'none',
          }}
        />

        {/* Zoom: quiet at 100 %, accent when zoomed; click resets. */}
        <button
          type="button"
          data-tabwin-zoom
          data-zoomed={zoomed() ? 'true' : undefined}
          aria-label={t('tabwin.zoom_reset')}
          title={t('tabwin.zoom', { percent: String(zoomPercent(zoom())) })}
          onClick={() => void applyZoom(1)}
          style={{
            height: '22px', padding: '0 8px', 'border-radius': '12px', 'font-size': '11px', 'font-family': 'inherit',
            'font-variant-numeric': 'tabular-nums', cursor: 'pointer', 'flex-shrink': '0',
            background: zoomed() ? 'var(--accent-bg)' : 'transparent',
            color: zoomed() ? 'var(--accent-text)' : 'var(--text-ghost)',
            border: `1px solid ${zoomed() ? 'var(--accent)' : 'var(--border-subtle)'}`,
          }}
        >
          {zoomPercent(zoom())}%
        </button>

        <button
          type="button"
          data-tabwin-find-toggle
          aria-label={t('tabwin.find')}
          aria-pressed={findOpen()}
          title={t('tabwin.find')}
          onClick={() => (findOpen() ? closeFind() : openFind())}
          style={{ ...iconButton, color: findOpen() ? 'var(--accent-text)' : 'var(--text-secondary)' }}
        >
          <svg {...svg}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
        </button>

        {/* Shared with AI: always drawn, so it is never unclear whether an agent can see this page. */}
        <button
          type="button"
          data-tabwin-share
          data-shared={sharedNow() ? 'true' : 'false'}
          aria-pressed={sharedNow()}
          aria-label={t(sharedNow() ? 'tabwin.shared_on' : 'tabwin.shared_off')}
          title={t(sharedNow() ? 'tabwin.shared_on_tip' : 'tabwin.shared_off_tip')}
          disabled={!active()}
          onClick={() => {
            const tab = active();
            if (tab) void invoke('tabwin_set_shared', { tabId: tab.tabId, shared: !tab.shared });
          }}
          style={{
            display: 'inline-flex', 'align-items': 'center', gap: '4px', height: '24px', padding: '0 9px', 'flex-shrink': '0',
            'border-radius': '999px', 'font-size': '11px', 'font-weight': '600', 'font-family': 'inherit', cursor: 'pointer',
            'white-space': 'nowrap',
            border: `1px solid ${sharedNow() ? `${AGENT}88` : 'var(--border-subtle)'}`,
            background: sharedNow() ? `${AGENT}1a` : 'transparent',
            color: sharedNow() ? AGENT : 'var(--text-muted)',
          }}
        >
          <svg {...svg} width="11" height="11">
            <rect x="4" y="8" width="16" height="12" rx="3" />
            <path d="M12 8V4M8 14h.01M16 14h.01" />
          </svg>
          {t(sharedNow() ? 'tabwin.shared_on' : 'tabwin.shared_off')}
        </button>

        <Show when={state()?.kind === 'detached' && active()}>
          {(tab) => (
            <button
              type="button"
              data-tabwin-return
              title={t('tabwin.return_tip')}
              onClick={() => void invoke('browser_attach', { tabId: tab().tabId })}
              style={{
                height: '28px', padding: '0 10px', 'flex-shrink': '0', 'border-radius': 'var(--radius-sm)', cursor: 'pointer',
                background: 'var(--accent-bg)', color: 'var(--accent-text)', border: '1px solid var(--accent)',
                'font-family': 'inherit', 'font-size': 'var(--font-small)', 'font-weight': '600', 'white-space': 'nowrap',
              }}
            >
              {t('tabwin.return')}
            </button>
          )}
        </Show>
      </div>

      {/* Find in page. */}
      <Show when={findOpen()}>
        <div
          data-tabwin-find
          style={{ display: 'flex', 'align-items': 'center', gap: '4px', height: '36px', padding: '0 8px', 'border-top': '1px solid var(--border-subtle)', 'box-sizing': 'border-box' }}
        >
          <input
            ref={findInput}
            data-tabwin-find-input
            type="text"
            spellcheck={false}
            autocomplete="off"
            aria-label={t('tabwin.find')}
            placeholder={t('tabwin.find_placeholder')}
            value={query()}
            onInput={(e) => onQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void findMove(e.shiftKey ? 'prev' : 'next');
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeFind();
              }
            }}
            style={{
              flex: '1', 'min-width': '0', height: '26px', padding: '0 10px', background: 'var(--input-bg-rest)',
              border: '1px solid var(--input-border-rest)', 'border-radius': 'var(--radius-sm)', color: 'var(--text-primary)',
              'font-family': 'inherit', 'font-size': 'var(--font-small)', 'user-select': 'text', outline: 'none',
            }}
          />
          <span data-tabwin-find-count aria-live="polite" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'min-width': '56px', 'text-align': 'right', 'font-variant-numeric': 'tabular-nums' }}>
            {result() === null ? '' : result()!.count === 0 ? t('tabwin.find_none') : t('tabwin.find_count', { position: String(parts().position), total: String(parts().total) })}
          </span>
          <button type="button" data-tabwin-find-prev aria-label={t('tabwin.find_prev')} title={t('tabwin.find_prev')} onClick={() => void findMove('prev')} style={iconButton}>
            <svg {...svg}><path d="m18 15-6-6-6 6" /></svg>
          </button>
          <button type="button" data-tabwin-find-next aria-label={t('tabwin.find_next')} title={t('tabwin.find_next')} onClick={() => void findMove('next')} style={iconButton}>
            <svg {...svg}><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <button type="button" data-tabwin-find-close aria-label={t('tabwin.find_close')} title={t('tabwin.find_close')} onClick={closeFind} style={iconButton}>
            <svg {...svg}><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
      </Show>
    </div>
  );
}
