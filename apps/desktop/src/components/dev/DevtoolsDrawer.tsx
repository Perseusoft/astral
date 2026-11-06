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
 * ## Tabs
 *
 * **Problems** (the default when the tab has any) embeds the Error Inbox's
 * cards (`ErrorGroupList`): Rust's groups while Developer mode is on, groups
 * built from the drawer's own capture otherwise. Each card can jump to its
 * row in **Network** or **Console**.
 *
 * **Performance** (#33, `PerfView`): the tab's documents' load and render
 * timing — vitals, hints, load timeline, weight, the page's recent loads —
 * from the same activity store. Its badge counts the current document's
 * poor vitals.
 *
 * ## AI
 *
 * Under the tabs, `AiBar`: whether AI agents can read this tab (the same
 * state and action as the header's "Share with AI"), "Ask AI about this tab"
 * and "Copy summary for AI" (`buildTabSummary`, with MCP hints only when an
 * agent can reach the tab).
 *
 * ## Data
 *
 * `store/devtools-activity.ts` (watch / list / live events / clear),
 * `store/devtools-errors.ts` (the inbox) and the pure rules in
 * `lib/devtools.ts`. "Ask AI" goes through the same `astral:submit-query`
 * event as the Error Inbox.
 */

import { type Component, Match, Show, Switch, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';

import { t } from '../../i18n';
import type { ConsoleEntry, ErrorGroup, NavMark, NetRequest, PerfRecord, PerfSample } from '../../lib/commands';
import { DEFAULT_SLOW_API_MS } from '../../lib/commands';
import {
  DEFAULT_NET_FILTER,
  buildConsolePrompt,
  buildCurl,
  buildRequestPrompt,
  buildTabSummary,
  consoleErrorCount,
  isErrorRequest,
  issueTarget,
  issuesMcpHint,
  localIssues,
  type NetFilter,
} from '../../lib/devtools';
import { buildPerfPrompt, latestRecord, poorVitalCount } from '../../lib/devtools-perf';
import { buildAskPrompt, buildReportForAll } from '../../lib/error-inbox';
import { isMac } from '../../lib/platform';
import { browserStore } from '../../store/browser';
import { devmcpSettings } from '../../store/devmcp';
import {
  DRAWER_MIN_HEIGHT,
  activityLoading,
  activityOf,
  activityUnavailable,
  agentCanReach,
  clearActivity,
  closeDrawer,
  consumeDrawerFocus,
  drawerFocus,
  drawerHeight,
  isDrawerOpen,
  perfHistoryOf,
  preserveLog,
  setDrawerHeight,
  setPreserveLog,
  toggleDrawer,
  watchError,
  type DrawerView,
} from '../../store/devtools-activity';
import { clearErrors, errorList, errorsActive, errorsLoading, loadErrors, openErrorInbox } from '../../store/devtools-errors';
import { nativeOcclusion } from '../../store/native-occlusion';
import { openTestsPanel } from '../../store/saved-tests';
import { AiBar } from './devtools/AiBar';
import { ConsoleView, type ConsoleFilter } from './devtools/ConsoleView';
import { IssuesView } from './devtools/IssuesView';
import { NetworkView } from './devtools/NetworkView';
import { PerfView } from './devtools/PerfView';
import { SMALL_BTN, TabStrip, copyText } from './devtools/shared';
import { askAstral } from './ErrorInbox';

/** Room always left for the page above the drawer. */
const MIN_PAGE_HEIGHT = 120;

type DrawerTab = DrawerView;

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
  /** The tab the user picked; `null` until then (or until the first load decides). */
  const [chosen, setChosen] = createSignal<DrawerTab | null>(null);
  const [focusSeq, setFocusSeq] = createSignal<number | null>(null, { equals: false });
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
  const perfRecords = () => state().perf;
  const currentPerf = createMemo(() => latestRecord(state().perf));
  const perfPoor = createMemo(() => poorVitalCount(currentPerf()));

  /* Problems: Rust's inbox while it runs and has answered, the drawer's own capture otherwise. */
  const inboxList = () => (errorsActive() ? errorList(props.tabId) : null);
  const issues = createMemo<readonly ErrorGroup[]>(() => inboxList()?.groups ?? localIssues(state(), slowMs()));
  const issuesSource = () => (inboxList() ? 'inbox' : 'local') as 'inbox' | 'local';
  createEffect(() => {
    if (errorsActive()) void loadErrors(props.tabId);
  });

  /** Problems first when there are any, once; after that the user's choice holds. */
  const tab = (): DrawerTab => chosen() ?? (issues().length > 0 ? 'issues' : 'network');
  createEffect(() => {
    if (chosen() !== null) return;
    if (issues().length > 0) setChosen('issues');
    else if (state().loaded && !(errorsActive() && errorsLoading(props.tabId))) setChosen('network');
  });
  const setTab = (next: DrawerTab) => setChosen(next);

  /* An agent's devtools_show: its view (and request, with Timing), once. */
  const [detailFocus, setDetailFocus] = createSignal<{ id: string; tab: 'timing'; seq: number } | null>(null);
  createEffect(
    on(
      () => drawerFocus(props.tabId),
      (f) => {
        if (!f) return;
        setChosen(f.view);
        if (f.view === 'network' && f.requestId) {
          setNetFilter({ ...DEFAULT_NET_FILTER });
          setSelectedId(f.requestId);
          setDetailFocus(f.detailTab ? { id: f.requestId, tab: f.detailTab, seq: f.seq } : null);
        }
        consumeDrawerFocus(props.tabId, f.seq);
      },
    ),
  );
  // Picking another request drops the agent's detail tab.
  createEffect(
    on(selectedId, (id) => {
      const f = detailFocus();
      if (f && f.id !== id) setDetailFocus(null);
    }, { defer: true }),
  );

  // Looking at Problems marks the inbox seen, like opening the header popover.
  createEffect(() => {
    if (tab() !== 'issues' || !errorsActive()) return;
    onCleanup(openErrorInbox(props.tabId));
  });

  const hasData = () =>
    issues().length > 0 || state().requests.length > 0 || state().entries.length > 0 || state().navs.length > 0 || state().perf.length > 0;
  const summary = () =>
    buildTabSummary({ state: state(), issues: issues(), slowMs: slowMs(), mcpTabId: mcpTab(), perfHistory: perfHistoryOf(currentPerf()?.url) });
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

  function askPerf(r: PerfRecord, history: readonly PerfSample[]) {
    askAstral(buildPerfPrompt(r, { history, mcpTabId: mcpTab() }));
  }

  function askIssues(list: readonly ErrorGroup[]) {
    if (list.length === 0) return;
    const tabId = mcpTab();
    askAstral(tabId ? `${buildAskPrompt(list)}\n\n${issuesMcpHint(list, tabId)}` : buildAskPrompt(list));
  }

  async function copyIssues(list: readonly ErrorGroup[]) {
    if (list.length === 0) return;
    try {
      await copyText(buildReportForAll(list));
      flash(t(list.length === 1 ? 'errors.copied' : 'errors.copied_many', { n: String(list.length) }), 'ok');
    } catch (error) {
      flash(t('devtools.copy_failed', { error: String(error) }), 'error');
    }
  }

  function revealIssue(g: ErrorGroup) {
    const target = issueTarget(g, state());
    if (!target) return;
    if (target.tab === 'network') {
      setNetFilter({ ...DEFAULT_NET_FILTER });
      setSelectedId(target.id);
      setTab('network');
    } else {
      setConsoleFilter({ level: 'all', text: '' });
      setTab('console');
      setFocusSeq(target.seq);
    }
  }

  function revealLabel(g: ErrorGroup): string | null {
    const target = issueTarget(g, state());
    return target ? t(target.tab === 'network' ? 'devtools.issues.reveal_network' : 'devtools.issues.reveal_console') : null;
  }

  async function copySummary() {
    try {
      await copyText(summary());
      flash(t('devtools.ai.copied_summary'), 'ok');
    } catch (error) {
      flash(t('devtools.copy_failed', { error: String(error) }), 'error');
    }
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
        {/* Narrow drawer: the tabs scroll sideways rather than push the buttons out. */}
        <div data-devtools-tabs-scroll style={{ 'min-width': '0', 'overflow-x': 'auto', 'overflow-y': 'hidden', 'scrollbar-width': 'none', 'flex-shrink': '1' }}>
        <TabStrip<DrawerTab>
          idBase={idBase()}
          label={t('devtools.tabs_label')}
          active={tab()}
          onSelect={setTab}
          tabs={[
            { key: 'issues', label: t('devtools.tab.issues'), badge: issues().length, badgeLabel: t('devtools.tab_issues', { n: String(issues().length) }) },
            { key: 'network', label: t('devtools.tab.network'), badge: netErrors(), badgeLabel: t('devtools.tab_errors', { n: String(netErrors()) }) },
            { key: 'console', label: t('devtools.tab.console'), badge: consoleErrors(), badgeLabel: t('devtools.tab_errors', { n: String(consoleErrors()) }) },
            { key: 'perf', label: t('devtools.tab.perf'), badge: perfPoor(), badgeLabel: t('devtools.tab_perf_poor', { n: String(perfPoor()) }) },
          ]}
        />
        </div>
        <span style={{ flex: '1' }} />
        <span role="status" data-devtools-note={note()?.tone} style={{ 'font-size': '10.5px', color: note()?.tone === 'error' ? 'var(--red)' : 'var(--green)', 'white-space': 'nowrap' }}>
          {note()?.text ?? ''}
        </span>
        <Show when={activityLoading(props.tabId)}>
          <span style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('common.loading')}</span>
        </Show>
        <button
          type="button"
          data-devtools-tests
          title={t('tests.open_panel')}
          onClick={() => openTestsPanel()}
          style={{ ...SMALL_BTN, border: '1px solid transparent', color: 'var(--text-muted)' }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 3h6M10 3v6L4.5 18.5A2 2 0 006.2 21.5h11.6a2 2 0 001.7-3L14 9V3" />
          </svg>
          {t('tests.title')}
        </button>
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

      <AiBar tabId={props.tabId} hasData={hasData()} onAsk={() => askAstral(summary())} onCopy={() => void copySummary()} />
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
          <Match when={tab() === 'issues'}>
            <IssuesView
              groups={issues}
              source={issuesSource}
              loading={errorsActive() && errorsLoading(props.tabId) && issues().length === 0}
              recorded={() => ({ requests: state().requests.length, messages: state().entries.length })}
              onCopy={(list) => void copyIssues(list)}
              onAsk={askIssues}
              onReveal={revealIssue}
              revealLabel={revealLabel}
              onClear={issuesSource() === 'inbox' ? () => void clearErrors(props.tabId) : undefined}
            />
          </Match>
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
              detailFocus={detailFocus}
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
              groups={issues}
              focusSeq={focusSeq}
              filter={consoleFilter}
              setFilter={setConsoleFilter}
              preserve={preserveLog}
              setPreserve={setPreserveLog}
              onClear={() => void clearActivity(props.tabId, 'console')}
              onAsk={askEntry}
            />
          </Match>
          <Match when={tab() === 'perf'}>
            <PerfView
              tabId={props.tabId}
              records={perfRecords}
              loading={activityLoading(props.tabId)}
              onClear={() => void clearActivity(props.tabId, 'perf')}
              onAsk={askPerf}
            />
          </Match>
        </Switch>
      </div>
    </section>
  );
};

export default DevtoolsDrawer;
