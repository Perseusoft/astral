/**
 * The "Console" tab: level and text filters, then the page's messages with a
 * separator per navigation, repeats folded into a count, the source as
 * `file:line`, an expandable stack, and "Ask AI" on errors.
 *
 * Rows have varying heights (multi-line messages, open stacks), so instead of
 * virtualizing, only the last {@link CONSOLE_RENDER_CAP} rows are rendered and
 * the rest is announced. Sticks to the bottom while the user is there.
 */

import { type Accessor, type Component, For, Show, createEffect, createMemo, createSignal, on, onMount } from 'solid-js';

import { t } from '../../../i18n';
import type { ConsoleEntry, ConsoleLevel, NavMark } from '../../../lib/commands';
import {
  CONSOLE_LEVEL_FILTERS,
  type ActivityState,
  type ConsoleLevelFilter,
  type ConsoleRow,
  formatClockMs,
  formatSinceNav,
  groupConsole,
  matchesConsoleFilter,
  navLabel,
  sectionsByNav,
  sourceLabel,
} from '../../../lib/devtools';
import { ASK_BTN, MONO_BOX, MUTED_NOTE, SMALL_BTN, TEXT_INPUT, chipStyle } from './shared';

export const CONSOLE_RENDER_CAP = 500;

export interface ConsoleFilter {
  level: ConsoleLevelFilter;
  text: string;
}

type Item =
  | { kind: 'nav'; key: string; nav: NavMark | null; navId: number }
  | { kind: 'row'; key: string; row: ConsoleRow; nav: NavMark | null; start: number };

const LEVEL_COLOR: Record<ConsoleLevel, string> = {
  error: 'var(--red)',
  warn: 'var(--amber)',
  info: 'var(--horizon)',
  log: 'var(--text-primary)',
  debug: 'var(--text-muted)',
};

export const ConsoleView: Component<{
  tabId: string;
  state: Accessor<ActivityState>;
  filter: Accessor<ConsoleFilter>;
  setFilter: (next: ConsoleFilter) => void;
  preserve: Accessor<boolean>;
  setPreserve: (v: boolean) => void;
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
    if (!old || old.kind !== item.kind || old.nav !== item.nav) return item;
    if (item.kind === 'nav') return old;
    const o = old as Extract<Item, { kind: 'row' }>;
    const r = item.row;
    return o.row.entry === r.entry && o.row.count === r.count && o.row.lastTs === r.lastTs && o.start === item.start ? old : item;
  }

  const items = createMemo<Item[]>(() => {
    const filter = f();
    const s = props.state();
    const entries = s.entries.filter((e) => matchesConsoleFilter(e, filter.level, filter.text));
    const out: Item[] = [];
    for (const sec of sectionsByNav(entries, s.navs, (e) => e.ts, props.preserve())) {
      out.push(stable({ kind: 'nav', key: `nav:${sec.navId}`, nav: sec.nav, navId: sec.navId }));
      for (const row of groupConsole(sec.items)) out.push(stable({ kind: 'row', key: `e:${row.entry.seq}`, row, nav: sec.nav, start: sec.start }));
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
          <div data-devtools-console-empty style={{ ...MUTED_NOTE, padding: '14px 10px', 'text-align': 'center' }}>{t('devtools.console.empty')}</div>
        </Show>
        <Show when={props.state().entries.length > 0 && rowCount() === 0}>
          <div data-devtools-console-empty-filter style={{ ...MUTED_NOTE, padding: '10px', 'text-align': 'center' }}>{t('devtools.console.empty_filter')}</div>
        </Show>
        <For each={rendered()}>
          {(item) =>
            item.kind === 'nav' ? (
              <div
                role="separator"
                data-devtools-nav={item.navId}
                data-nav-kind={item.nav?.kind ?? 'unknown'}
                title={item.nav?.url}
                style={{
                  padding: '3px 8px',
                  'font-size': '10px',
                  'font-weight': '600',
                  color: 'var(--horizon)',
                  background: 'color-mix(in srgb, var(--horizon) 7%, transparent)',
                  'border-top': '1px solid color-mix(in srgb, var(--horizon) 35%, transparent)',
                  'white-space': 'nowrap',
                  overflow: 'hidden',
                  'text-overflow': 'ellipsis',
                }}
              >
                {item.nav ? navLabel(item.nav) : t('devtools.nav.unknown')}
              </div>
            ) : (
              <ConsoleLine item={item} onAsk={props.onAsk} />
            )
          }
        </For>
      </div>
    </div>
  );
};

const ConsoleLine: Component<{ item: Extract<Item, { kind: 'row' }>; onAsk: (e: ConsoleEntry, nav: NavMark | null, count: number) => void }> = (p) => {
  const e = () => p.item.row.entry;
  const color = () => LEVEL_COLOR[e().level] ?? 'var(--text-primary)';
  const tinted = () => e().level === 'error' || e().level === 'warn';
  const [expanded, setExpanded] = createSignal(false);
  const long = () => e().text.length > 240 || e().text.split('\n').length > 3;
  const src = () => sourceLabel(e().source);
  return (
    <div
      role="listitem"
      data-devtools-entry={e().seq}
      data-level={e().level}
      style={{
        display: 'flex',
        gap: '8px',
        padding: '3px 8px 3px 6px',
        'border-top': '1px solid var(--border-subtle)',
        'border-left': `2px solid ${tinted() ? color() : 'transparent'}`,
        background: tinted() ? `color-mix(in srgb, ${color()} 7%, transparent)` : 'transparent',
        'font-size': '11px',
        'align-items': 'flex-start',
      }}
    >
      <Show when={p.item.row.count > 1}>
        <span
          data-devtools-entry-count
          class="mono"
          aria-label={t('devtools.console.count_tip', { n: String(p.item.row.count) })}
          title={t('devtools.console.count_tip', { n: String(p.item.row.count) })}
          style={{ 'flex-shrink': '0', 'margin-top': '1px', padding: '0 5px', 'border-radius': '999px', background: 'var(--surface-2)', color: color(), 'font-size': '9.5px', 'font-weight': '700', 'line-height': '14px' }}
        >
          {p.item.row.count}
        </span>
      </Show>
      <div style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
        <span
          class="mono"
          data-devtools-entry-text
          onClick={() => long() && setExpanded(!expanded())}
          style={{
            color: e().level === 'log' ? 'var(--text-primary)' : color(),
            'white-space': 'pre-wrap',
            'overflow-wrap': 'anywhere',
            'line-height': '1.45',
            cursor: long() ? 'pointer' : 'default',
            ...(expanded() || !long() ? {} : { display: '-webkit-box', '-webkit-line-clamp': '3', '-webkit-box-orient': 'vertical', overflow: 'hidden' }),
          }}
        >
          {e().text}
        </span>
        <Show when={e().stack?.trim()}>
          <details data-devtools-entry-stack>
            <summary style={{ 'font-size': '10px', color: 'var(--text-muted)', cursor: 'pointer' }}>{t('devtools.console.stack')}</summary>
            <pre class="mono" tabindex="0" style={{ ...MONO_BOX, 'margin-top': '3px', 'max-height': '160px', overflow: 'auto' }}>{e().stack}</pre>
          </details>
        </Show>
      </div>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-shrink': '0' }}>
        <Show when={e().level === 'error'}>
          <button type="button" data-devtools-ask-entry style={{ ...ASK_BTN, height: '18px', padding: '0 6px', 'font-size': '10px' }} onClick={() => p.onAsk(e(), p.item.nav, p.item.row.count)}>
            {t('devtools.ask')}
          </button>
        </Show>
        <Show when={src()}>
          <span class="mono" data-devtools-entry-source title={`${e().source!.url}:${e().source!.line}:${e().source!.col}`} style={{ 'font-size': '10px', color: 'var(--text-muted)', 'text-decoration': 'underline dotted', 'max-width': '160px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {src()}
          </span>
        </Show>
        <span class="mono" title={formatClockMs(p.item.row.lastTs)} style={{ 'font-size': '10px', color: 'var(--text-ghost)', 'white-space': 'nowrap' }}>
          {formatSinceNav(e().ts, p.item.start)}
        </span>
      </div>
    </div>
  );
};
