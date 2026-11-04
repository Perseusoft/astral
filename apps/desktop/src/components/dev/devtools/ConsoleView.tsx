/**
 * The "Console" tab: level and text filters, then the page's messages as
 * readable rows in the style of the Error Inbox: a level icon and colour, the
 * message, then a line with `file:line`, the user action that came right
 * before it ("tras click en «Pagar»"), the time; repeats folded into a count;
 * an expandable stack; and "Ask AI" on warnings and errors.
 *
 * A separator per navigation; runs of navigations with nothing under the
 * filter fold into one line. With nothing to list, an empty state says what
 * to do instead of leaving bare separators.
 *
 * Rows have varying heights (multi-line messages, open stacks), so instead of
 * virtualizing, only the last {@link CONSOLE_RENDER_CAP} rows are rendered and
 * the rest is announced. Sticks to the bottom while the user is there.
 */

import { type Accessor, type Component, For, Match, Show, Switch, createEffect, createMemo, createSignal, on, onMount } from 'solid-js';

import { t } from '../../../i18n';
import type { ConsoleEntry, ConsoleLevel, ErrorAction, ErrorGroup, NavMark } from '../../../lib/commands';
import {
  CONSOLE_LEVEL_FILTERS,
  type ActivityState,
  type ConsoleLevelFilter,
  type ConsoleRow,
  actionText,
  collapseEmptySections,
  emptySectionLabel,
  formatClock,
  formatClockMs,
  formatSinceNav,
  gapLabel,
  groupConsole,
  matchesConsoleFilter,
  navLabel,
  precedingAction,
  sectionsByNav,
  sourceLabel,
} from '../../../lib/devtools';
import { ASK_BTN, EmptyState, MONO_BOX, MUTED_NOTE, NavGap, NavLine, SMALL_BTN, TEXT_INPUT, chipStyle } from './shared';

export const CONSOLE_RENDER_CAP = 500;

export interface ConsoleFilter {
  level: ConsoleLevelFilter;
  text: string;
}

type Item =
  | { kind: 'nav'; key: string; nav: NavMark | null; navId: number; empty: boolean }
  | { kind: 'gap'; key: string; navs: NavMark[] }
  | { kind: 'row'; key: string; row: ConsoleRow; nav: NavMark | null; start: number; action: ErrorAction | null };

const LEVEL_COLOR: Record<ConsoleLevel, string> = {
  error: 'var(--red)',
  warn: 'var(--amber)',
  info: 'var(--horizon)',
  log: 'var(--text-secondary)',
  debug: 'var(--text-muted)',
};

const LevelIcon: Component<{ level: ConsoleLevel }> = (p) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={LEVEL_COLOR[p.level] ?? 'currentColor'} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
    {p.level === 'error' ? (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M15 9l-6 6M9 9l6 6" />
      </>
    ) : p.level === 'warn' ? (
      <>
        <path d="M10.3 3.9L2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
        <path d="M12 9v4M12 16.5h.01" />
      </>
    ) : p.level === 'info' ? (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5M12 7.5h.01" />
      </>
    ) : p.level === 'debug' ? (
      <>
        <circle cx="12" cy="12" r="2.5" />
      </>
    ) : (
      <path d="M8 6l6 6-6 6" />
    )}
  </svg>
);

export const ConsoleView: Component<{
  tabId: string;
  state: Accessor<ActivityState>;
  /** The Problems tab's groups: an entry's group knows which action led to it. */
  groups?: Accessor<readonly ErrorGroup[]>;
  filter: Accessor<ConsoleFilter>;
  setFilter: (next: ConsoleFilter) => void;
  preserve: Accessor<boolean>;
  setPreserve: (v: boolean) => void;
  /** Scroll to (and flash) the row holding this entry: a Problems card's "Show in Console". */
  focusSeq?: Accessor<number | null>;
  onClear: () => void;
  onAsk: (e: ConsoleEntry, nav: NavMark | null, count: number) => void;
}> = (props) => {
  let scroller: HTMLDivElement | undefined;
  let stick = true;
  const f = () => props.filter();

  const levelCounts = createMemo(() => {
    const c: Record<ConsoleLevelFilter, number> = { all: 0, error: 0, warn: 0, info: 0, log: 0, debug: 0 };
    for (const e of props.state().entries) {
      const n = Math.max(1, e.count || 1);
      c.all += n;
      if (e.level in c) c[e.level] += n;
    }
    return c;
  });

  // Items keep their identity while nothing about them changed, so `<For>`
  // only builds DOM for new or changed lines, not the whole list per entry.
  let cache = new Map<string, Item>();
  function stable(item: Item): Item {
    const old = cache.get(item.key);
    if (!old || old.kind !== item.kind) return item;
    if (item.kind === 'gap') {
      const o = old as Extract<Item, { kind: 'gap' }>;
      return o.navs.length === item.navs.length && o.navs.every((n, i) => n === item.navs[i]) ? old : item;
    }
    if (item.kind === 'nav') {
      const o = old as Extract<Item, { kind: 'nav' }>;
      return o.nav === item.nav && o.empty === item.empty ? old : item;
    }
    const o = old as Extract<Item, { kind: 'row' }>;
    const r = item.row;
    return o.nav === item.nav && o.row.entry === r.entry && o.row.count === r.count && o.row.lastTs === r.lastTs && o.start === item.start && o.action === item.action ? old : item;
  }

  const shownEntries = createMemo(() => {
    const filter = f();
    return props.state().entries.filter((e) => matchesConsoleFilter(e, filter.level, filter.text));
  });

  const items = createMemo<Item[]>(() => {
    const s = props.state();
    const entries = shownEntries();
    const groups = props.groups?.() ?? [];
    const out: Item[] = [];
    if (entries.length > 0) {
      for (const run of collapseEmptySections(sectionsByNav(entries, s.navs, (e) => e.ts, props.preserve()))) {
        if (run.kind === 'gap') {
          out.push(stable({ kind: 'gap', key: run.key, navs: run.navs }));
          continue;
        }
        const sec = run.section;
        out.push(stable({ kind: 'nav', key: `nav:${sec.navId}`, nav: sec.nav, navId: sec.navId, empty: sec.items.length === 0 }));
        for (const row of groupConsole(sec.items)) {
          const action = row.entry.level === 'error' || row.entry.level === 'warn' ? precedingAction(row.entry, s.requests, groups) : null;
          out.push(stable({ kind: 'row', key: `e:${row.entry.seq}`, row, nav: sec.nav, start: sec.start, action }));
        }
      }
    }
    cache = new Map(out.map((i) => [i.key, i]));
    return out;
  });

  const rowCount = createMemo(() => items().reduce((n, i) => n + (i.kind === 'row' ? 1 : 0), 0));

  /** The last CONSOLE_RENDER_CAP rows, with the separators they fall under. */
  const rendered = createMemo(() => {
    const all = items();
    if (rowCount() <= CONSOLE_RENDER_CAP) return all;
    let seen = 0;
    let cut = all.length;
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i].kind === 'row' && ++seen > CONSOLE_RENDER_CAP) break;
      cut = i;
    }
    const tail = all.slice(cut);
    // Keep the separator of the section the cut lands in.
    if (tail[0]?.kind === 'row') {
      for (let i = cut - 1; i >= 0; i--) {
        if (all[i].kind === 'nav') return [all[i], ...tail];
      }
    }
    return tail;
  });

  onMount(() => {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });

  createEffect(
    on(
      () => items().length,
      () => {
        if (!stick || !scroller) return;
        requestAnimationFrame(() => {
          if (scroller) scroller.scrollTop = scroller.scrollHeight;
        });
      },
      { defer: true },
    ),
  );

  // "Show in Console": the row that holds the entry (a folded repeat lives in
  // the row of the first one), scrolled into view and flashed.
  const [flashKey, setFlashKey] = createSignal<string | null>(null);
  createEffect(
    on(
      () => props.focusSeq?.() ?? null,
      (seq) => {
        if (seq == null) return;
        const target = props.state().entries.find((e) => e.seq === seq);
        if (!target) return;
        let key: string | null = null;
        for (const it of items()) if (it.kind === 'row' && it.row.entry.navId === target.navId && it.row.entry.seq <= seq) key = it.key;
        if (!key) return;
        stick = false;
        setFlashKey(key);
        requestAnimationFrame(() => {
          const el = scroller?.querySelector<HTMLElement>(`[data-devtools-entry="${key!.slice(2)}"]`);
          el?.scrollIntoView?.({ block: 'center' });
        });
        setTimeout(() => setFlashKey((k) => (k === key ? null : k)), 1_600);
      },
    ),
  );

  const filtered = () => f().level !== 'all' || f().text.trim() !== '';

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%', 'min-height': '0' }}>
      <div role="group" aria-label={t('devtools.console.filter_label')} style={{ display: 'flex', 'align-items': 'center', gap: '4px', padding: '4px 8px', 'flex-wrap': 'wrap', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
        <input
          type="search"
          data-devtools-console-filter
          value={f().text}
          placeholder={t('devtools.console.filter_placeholder')}
          aria-label={t('devtools.console.filter_placeholder')}
          spellcheck={false}
          onInput={(e) => props.setFilter({ ...f(), text: e.currentTarget.value })}
          style={{ ...TEXT_INPUT, width: '170px' }}
        />
        <For each={CONSOLE_LEVEL_FILTERS}>
          {(level) => (
            <button type="button" data-devtools-console-level={level} aria-pressed={f().level === level ? 'true' : 'false'} onClick={() => props.setFilter({ ...f(), level })} style={chipStyle(f().level === level)}>
              <Show when={level !== 'all'}>
                <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: LEVEL_COLOR[level as ConsoleLevel], opacity: levelCounts()[level] > 0 ? '1' : '0.35' }} />
              </Show>
              {t(`devtools.console.level.${level}`)}
              <span class="mono" data-devtools-level-count style={{ 'font-size': '9.5px', opacity: '0.8' }}>{levelCounts()[level]}</span>
            </button>
          )}
        </For>
        <span style={{ flex: '1' }} />
        <label title={t('devtools.preserve_tip')} style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'font-size': '10.5px', color: 'var(--text-secondary)', cursor: 'pointer', 'white-space': 'nowrap' }}>
          <input type="checkbox" data-devtools-preserve checked={props.preserve()} onChange={(e) => props.setPreserve(e.currentTarget.checked)} style={{ margin: '0', 'accent-color': 'var(--accent)' }} />
          {t('devtools.preserve')}
        </label>
        <button type="button" data-devtools-console-clear title={t('devtools.clear_console_tip')} onClick={() => props.onClear()} style={SMALL_BTN}>
          {t('devtools.clear')}
        </button>
      </div>

      <div
        ref={scroller}
        role="list"
        tabindex="0"
        aria-label={t('devtools.console.list_label')}
        data-devtools-console-list
        onScroll={() => {
          if (scroller) stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24;
        }}
        style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', outline: 'none' }}
      >
        <Show when={rowCount() > CONSOLE_RENDER_CAP}>
          <div data-devtools-console-capped style={{ ...MUTED_NOTE, padding: '4px 10px', 'font-size': '10px' }}>
            {t('devtools.console.capped', { n: String(CONSOLE_RENDER_CAP), total: String(rowCount()) })}
          </div>
        </Show>
        <Show when={props.state().entries.length === 0}>
          <EmptyState
            attr="data-devtools-console-empty"
            icon="console"
            title={t('devtools.console.empty_title')}
            hint={t('devtools.console.empty_hint')}
            footnote={props.state().navs.length > 0 ? gapLabel(props.state().navs, 'console') : undefined}
          />
        </Show>
        <Show when={props.state().entries.length > 0 && shownEntries().length === 0 && filtered()}>
          <EmptyState
            attr="data-devtools-console-empty-filter"
            icon="filter"
            title={t('devtools.console.empty_filter')}
            action={{ label: t('devtools.net.clear_filters'), onClick: () => props.setFilter({ level: 'all', text: '' }) }}
          />
        </Show>
        <For each={rendered()}>
          {(item) => (
            <Switch>
              <Match when={item.kind === 'row' ? (item as Extract<Item, { kind: 'row' }>) : null}>
                {(row) => <ConsoleLine item={row()} flash={flashKey() === item.key} onAsk={props.onAsk} />}
              </Match>
              <Match when={item.kind === 'gap' ? (item as Extract<Item, { kind: 'gap' }>) : null}>
                {(g) => (
                  <div style={{ height: '24px', 'border-top': '1px solid var(--border-subtle)' }}>
                    <NavGap navs={g().navs} label={gapLabel(g().navs, 'console')} />
                  </div>
                )}
              </Match>
              <Match when={item.kind === 'nav' ? (item as Extract<Item, { kind: 'nav' }>) : null}>
                {(n) => (
                  <div style={{ height: '24px', 'border-top': '1px solid var(--border-subtle)' }}>
                    <NavLine
                      navId={n().navId}
                      nav={n().nav}
                      label={n().nav ? (n().empty ? emptySectionLabel(n().nav!, 'console') : navLabel(n().nav!)) : t('devtools.nav.unknown')}
                    />
                  </div>
                )}
              </Match>
            </Switch>
          )}
        </For>
      </div>
    </div>
  );
};

const ConsoleLine: Component<{ item: Extract<Item, { kind: 'row' }>; flash: boolean; onAsk: (e: ConsoleEntry, nav: NavMark | null, count: number) => void }> = (p) => {
  const e = () => p.item.row.entry;
  const color = () => LEVEL_COLOR[e().level] ?? 'var(--text-primary)';
  const tinted = () => e().level === 'error' || e().level === 'warn';
  const askable = () => e().level === 'error' || e().level === 'warn';
  const [expanded, setExpanded] = createSignal(false);
  const long = () => e().text.length > 240 || e().text.split('\n').length > 3;
  const src = () => sourceLabel(e().source);
  const textColor = () => (e().level === 'error' ? 'var(--red)' : e().level === 'warn' ? 'var(--amber)' : e().level === 'debug' ? 'var(--text-muted)' : 'var(--text-primary)');
  return (
    <div
      role="listitem"
      data-devtools-entry={e().seq}
      data-level={e().level}
      data-flash={p.flash ? 'true' : undefined}
      style={{
        display: 'flex',
        gap: '8px',
        padding: tinted() ? '6px 10px 6px 8px' : '4px 10px 4px 8px',
        'border-top': '1px solid var(--border-subtle)',
        'border-left': `2px solid ${p.flash ? 'var(--accent)' : tinted() ? color() : 'transparent'}`,
        background: p.flash ? 'var(--accent-bg)' : tinted() ? `color-mix(in srgb, ${color()} 7%, transparent)` : 'transparent',
        'font-size': '11.5px',
        'align-items': 'flex-start',
        transition: 'background 300ms',
      }}
    >
      <span title={t(`devtools.console.level_tip.${e().level}`)} style={{ 'margin-top': '2px', display: 'flex' }}>
        <LevelIcon level={e().level} />
      </span>
      <div style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
        <span
          class="mono"
          data-devtools-entry-text
          onClick={() => long() && setExpanded(!expanded())}
          style={{
            color: textColor(),
            'font-weight': tinted() ? '600' : '400',
            'white-space': 'pre-wrap',
            'overflow-wrap': 'anywhere',
            'line-height': '1.45',
            cursor: long() ? 'pointer' : 'default',
            ...(expanded() || !long() ? {} : { display: '-webkit-box', '-webkit-line-clamp': '3', '-webkit-box-orient': 'vertical', overflow: 'hidden' }),
          }}
        >
          {e().text}
        </span>
        <span style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px 10px', 'align-items': 'center', 'font-size': '10.5px', color: 'var(--text-muted)' }}>
          <Show when={src()}>
            <span
              class="mono"
              data-devtools-entry-source
              title={`${e().source!.url}:${e().source!.line}:${e().source!.col}`}
              style={{ color: 'var(--text-secondary)', 'text-decoration': 'underline dotted', 'max-width': '260px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}
            >
              {src()}
            </span>
          </Show>
          <Show when={p.item.action}>
            {(a) => (
              <span data-devtools-entry-action style={{ display: 'inline-flex', gap: '4px', 'align-items': 'center' }}>
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M9 9l5 12 1.8-5.2L21 14z" />
                  <path d="M4 4l3 3M4 11h3M11 4v3" />
                </svg>
                {actionText(a())}
              </span>
            )}
          </Show>
          <span class="mono" title={formatClockMs(p.item.row.lastTs)} style={{ color: 'var(--text-ghost)', 'white-space': 'nowrap' }}>
            {formatClock(e().ts)} · {formatSinceNav(e().ts, p.item.start)}
          </span>
          <Show when={e().stack?.trim()}>
            <details data-devtools-entry-stack style={{ 'flex-basis': '100%' }}>
              <summary style={{ 'font-size': '10.5px', color: 'var(--text-muted)', cursor: 'pointer' }}>{t('devtools.console.stack')}</summary>
              <pre class="mono" tabindex="0" style={{ ...MONO_BOX, 'margin-top': '3px', 'max-height': '160px', overflow: 'auto' }}>{e().stack}</pre>
            </details>
          </Show>
        </span>
      </div>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-shrink': '0' }}>
        <Show when={p.item.row.count > 1}>
          <span
            data-devtools-entry-count
            class="mono"
            aria-label={t('devtools.console.count_tip', { n: String(p.item.row.count) })}
            title={t('devtools.console.count_tip', { n: String(p.item.row.count) })}
            style={{ padding: '0 6px', 'border-radius': '999px', border: `1px solid ${tinted() ? color() : 'var(--border-default)'}`, color: tinted() ? color() : 'var(--text-secondary)', 'font-size': '10px', 'font-weight': '700', 'line-height': '15px' }}
          >
            {p.item.row.count}
          </span>
        </Show>
        <Show when={askable()}>
          <button type="button" data-devtools-ask-entry style={{ ...ASK_BTN, height: '20px', padding: '0 7px', 'font-size': '10px' }} onClick={() => p.onAsk(e(), p.item.nav, p.item.row.count)}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            </svg>
            {t('devtools.ask')}
          </button>
        </Show>
      </div>
    </div>
  );
};
