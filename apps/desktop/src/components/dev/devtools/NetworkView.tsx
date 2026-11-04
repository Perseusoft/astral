/**
 * The "Network" tab: filters, a virtualized table (one fixed-height row per
 * request, a separator per navigation) and, for the selected request, the
 * detail pane beside it.
 *
 * Virtualized because a busy page makes thousands of requests and every one
 * is a row: only the rows in view (plus an overscan) are in the DOM, and
 * `<Index>` reuses their nodes while scrolling. The list sticks to the bottom
 * while the user is at the bottom, like a live log.
 */

import { type Accessor, type Component, For, Index, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';

import { t } from '../../../i18n';
import type { NavMark, NetRequest } from '../../../lib/commands';
import {
  NET_TYPE_FILTERS,
  type NetFilter,
  type Section,
  formatBytes,
  formatClockMs,
  formatDuration,
  formatSinceNav,
  matchesNetFilter,
  navLabel,
  requestPath,
  sectionSpan,
  sectionsByNav,
  statusLabel,
  statusTone,
  toneColor,
  waterfallBar,
} from '../../../lib/devtools';
import type { ActivityState } from '../../../lib/devtools';
import { RequestDetail } from './RequestDetail';
import { MUTED_NOTE, SMALL_BTN, TEXT_INPUT, chipStyle } from './shared';

export const ROW_HEIGHT = 24;
const OVERSCAN = 10;

type Row =
  | { kind: 'nav'; key: string; section: Section<NetRequest> }
  | { kind: 'req'; key: string; req: NetRequest; nav: NavMark | null; start: number; end: number };

const TYPE_LABEL: Record<string, string> = {
  fetch: 'fetch',
  xhr: 'xhr',
  document: 'doc',
  script: 'js',
  stylesheet: 'css',
  image: 'img',
  font: 'font',
  other: 'other',
};

export const NetworkView: Component<{
  tabId: string;
  state: Accessor<ActivityState>;
  filter: Accessor<NetFilter>;
  setFilter: (next: NetFilter) => void;
  preserve: Accessor<boolean>;
  setPreserve: (v: boolean) => void;
  selectedId: Accessor<string | null>;
  setSelectedId: (id: string | null) => void;
  onClear: () => void;
  onCopyCurl: (r: NetRequest) => void;
  onAsk: (r: NetRequest, nav: NavMark | null) => void;
}> = (props) => {
  let scroller: HTMLDivElement | undefined;
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewport, setViewport] = createSignal(400);
  let stick = true;

  const f = () => props.filter();
  const patch = (p: Partial<NetFilter>) => props.setFilter({ ...f(), ...p });

  const sections = createMemo(() => {
    const filter = f();
    const s = props.state();
    const items = s.requests.filter((r) => matchesNetFilter(r, filter));
    return sectionsByNav(items, s.navs, (r) => r.startTs, props.preserve());
  });

  const rows = createMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const s of sections()) {
      out.push({ kind: 'nav', key: `nav:${s.navId}`, section: s });
      const span = sectionSpan(s);
      for (const r of s.items) out.push({ kind: 'req', key: r.id, req: r, nav: s.nav, start: span.start, end: span.end });
    }
    return out;
  });

  const shownCount = createMemo(() => rows().reduce((n, r) => n + (r.kind === 'req' ? 1 : 0), 0));
  const totalCount = () => props.state().requests.length;

  const range = createMemo(() => {
    const first = Math.max(0, Math.floor(scrollTop() / ROW_HEIGHT) - OVERSCAN);
    const last = Math.min(rows().length, Math.ceil((scrollTop() + viewport()) / ROW_HEIGHT) + OVERSCAN);
    return { first, last };
  });
  const visible = createMemo(() => rows().slice(range().first, range().last));

  const selected = createMemo(() => {
    const id = props.selectedId();
    if (!id) return null;
    const row = rows().find((r) => r.kind === 'req' && r.req.id === id);
    return row && row.kind === 'req' ? row : null;
  });

  function measure() {
    if (!scroller) return;
    const h = scroller.clientHeight || scroller.getBoundingClientRect().height;
    if (h > 0) setViewport(h);
  }

  onMount(() => {
    measure();
    if (typeof ResizeObserver !== 'undefined' && scroller) {
      const ro = new ResizeObserver(() => measure());
      ro.observe(scroller);
      onCleanup(() => ro.disconnect());
    }
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });

  // Live log: new rows keep the view at the bottom while it was there.
  createEffect(
    on(
      () => rows().length,
      () => {
        if (!stick || !scroller) return;
        requestAnimationFrame(() => {
          if (!scroller) return;
          scroller.scrollTop = scroller.scrollHeight;
          setScrollTop(scroller.scrollTop);
        });
      },
      { defer: true },
    ),
  );

  function onScroll() {
    if (!scroller) return;
    setScrollTop(scroller.scrollTop);
    stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - ROW_HEIGHT;
  }

  function reveal(index: number) {
    if (!scroller) return;
    const top = index * ROW_HEIGHT;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + ROW_HEIGHT - scroller.clientHeight;
    setScrollTop(scroller.scrollTop);
  }

  function onListKeyDown(e: KeyboardEvent) {
    const list = rows();
    const reqIdx = list.map((r, i) => (r.kind === 'req' ? i : -1)).filter((i) => i >= 0);
    if (reqIdx.length === 0) return;
    const cur = list.findIndex((r) => r.kind === 'req' && r.req.id === props.selectedId());
    const pos = reqIdx.indexOf(cur);
    let next = -1;
    if (e.key === 'ArrowDown') next = pos < 0 ? reqIdx[0] : reqIdx[Math.min(reqIdx.length - 1, pos + 1)];
    else if (e.key === 'ArrowUp') next = pos < 0 ? reqIdx[reqIdx.length - 1] : reqIdx[Math.max(0, pos - 1)];
    else if (e.key === 'Home') next = reqIdx[0];
    else if (e.key === 'End') next = reqIdx[reqIdx.length - 1];
    else if (e.key === 'Escape' && props.selectedId()) {
      e.preventDefault();
      e.stopPropagation();
      props.setSelectedId(null);
      return;
    }
    if (next < 0) return;
    e.preventDefault();
    const row = list[next];
    if (row.kind === 'req') props.setSelectedId(row.req.id);
    reveal(next);
  }

  const compact = () => !!selected();
  const columns = () => (compact() ? '50px minmax(0,1fr) 62px' : '50px minmax(0,1fr) 62px 44px 64px minmax(90px,150px)');
  const optionId = (id: string) => `devtools-${props.tabId}-req-${id}`;

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%', 'min-height': '0' }}>
      {/* Toolbar */}
      <div role="group" aria-label={t('devtools.net.filter_label')} style={{ display: 'flex', 'align-items': 'center', gap: '4px', padding: '4px 8px', 'flex-wrap': 'wrap', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
        <input
          type="search"
          data-devtools-net-filter
          value={f().text}
          placeholder={t('devtools.net.filter_placeholder')}
          aria-label={t('devtools.net.filter_placeholder')}
          spellcheck={false}
          onInput={(e) => patch({ text: e.currentTarget.value })}
          style={{ ...TEXT_INPUT, width: '170px' }}
        />
        <For each={NET_TYPE_FILTERS}>
          {(type) => (
            <button type="button" data-devtools-net-type={type} aria-pressed={f().type === type ? 'true' : 'false'} onClick={() => patch({ type })} style={chipStyle(f().type === type)}>
              {t(`devtools.net.type.${type}`)}
            </button>
          )}
        </For>
        <span aria-hidden="true" style={{ width: '1px', height: '14px', background: 'var(--border-default)', margin: '0 2px' }} />
        <button type="button" data-devtools-net-errors aria-pressed={f().errorsOnly ? 'true' : 'false'} onClick={() => patch({ errorsOnly: !f().errorsOnly })} style={chipStyle(f().errorsOnly)}>
          {t('devtools.net.errors_only')}
        </button>
        <button
          type="button"
          data-devtools-net-slow
          aria-pressed={f().slowOnly ? 'true' : 'false'}
          title={t('devtools.net.slow_tip', { ms: formatDuration(f().slowMs) })}
          onClick={() => patch({ slowOnly: !f().slowOnly })}
          style={chipStyle(f().slowOnly)}
        >
          {t('devtools.net.slow_only')}
        </button>
        <span style={{ flex: '1' }} />
        <label title={t('devtools.preserve_tip')} style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'font-size': '10.5px', color: 'var(--text-secondary)', cursor: 'pointer', 'white-space': 'nowrap' }}>
          <input type="checkbox" data-devtools-preserve checked={props.preserve()} onChange={(e) => props.setPreserve(e.currentTarget.checked)} style={{ margin: '0', 'accent-color': 'var(--accent)' }} />
          {t('devtools.preserve')}
        </label>
        <button type="button" data-devtools-net-clear title={t('devtools.clear_network_tip')} onClick={() => props.onClear()} style={SMALL_BTN}>
          {t('devtools.clear')}
        </button>
      </div>

      <div style={{ flex: '1', 'min-height': '0', display: 'grid', 'grid-template-columns': selected() ? 'minmax(220px, 2fr) minmax(260px, 3fr)' : '1fr' }}>
        {/* Table */}
        <div style={{ display: 'flex', 'flex-direction': 'column', 'min-width': '0', 'min-height': '0' }}>
          <div
            aria-hidden="true"
            style={{
              display: 'grid',
              'grid-template-columns': columns(),
              gap: '8px',
              padding: '0 8px',
              height: '20px',
              'align-items': 'center',
              'font-size': '9.5px',
              'font-weight': '700',
              'letter-spacing': '0.04em',
              'text-transform': 'uppercase',
              color: 'var(--text-muted)',
              'border-bottom': '1px solid var(--border-subtle)',
              'flex-shrink': '0',
            }}
          >
            <span>{t('devtools.net.col.method')}</span>
            <span>{t('devtools.net.col.url')}</span>
            <span>{t('devtools.net.col.status')}</span>
            <Show when={!compact()}>
              <span>{t('devtools.net.col.type')}</span>
              <span style={{ 'text-align': 'right' }}>{t('devtools.net.col.size')}</span>
              <span>{t('devtools.net.col.time')}</span>
            </Show>
          </div>
          <div
            ref={scroller}
            role="listbox"
            tabindex="0"
            aria-label={t('devtools.net.list_label')}
            aria-activedescendant={selected() ? optionId(selected()!.req.id) : undefined}
            data-devtools-net-list
            data-row-count={rows().length}
            onScroll={onScroll}
            onKeyDown={onListKeyDown}
            style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', position: 'relative', outline: 'none' }}
          >
            <Show when={totalCount() === 0 && props.state().navs.length === 0}>
              <div data-devtools-net-empty style={{ ...MUTED_NOTE, padding: '14px 10px', 'text-align': 'center' }}>{t('devtools.net.empty')}</div>
            </Show>
            <div style={{ height: `${rows().length * ROW_HEIGHT}px`, position: 'relative' }}>
              <Index each={visible()}>
                {(row, i) => {
                  const top = () => (range().first + i) * ROW_HEIGHT;
                  return (
                    <Show
                      when={row().kind === 'req' ? (row() as Extract<Row, { kind: 'req' }>) : null}
                      fallback={<NavSeparator section={(row() as Extract<Row, { kind: 'nav' }>).section} top={top()} />}
                    >
                      {(rq) => (
                        <ReqRow
                          row={rq()}
                          top={top()}
                          columns={columns()}
                          compact={compact()}
                          selected={props.selectedId() === rq().req.id}
                          id={optionId(rq().req.id)}
                          onSelect={() => props.setSelectedId(props.selectedId() === rq().req.id ? null : rq().req.id)}
                        />
                      )}
                    </Show>
                  );
                }}
              </Index>
            </div>
            <Show when={totalCount() > 0 && shownCount() === 0}>
              <div data-devtools-net-empty-filter style={{ ...MUTED_NOTE, padding: '10px', 'text-align': 'center' }}>{t('devtools.net.empty_filter')}</div>
            </Show>
          </div>
          <div data-devtools-net-count style={{ ...MUTED_NOTE, padding: '2px 8px', 'border-top': '1px solid var(--border-subtle)', 'flex-shrink': '0', 'font-size': '10px' }}>
            {t('devtools.net.count', { shown: String(shownCount()), total: String(totalCount()) })}
          </div>
        </div>

        <Show when={selected()}>
          {(row) => (
            <RequestDetail
              tabId={props.tabId}
              request={row().req}
              nav={row().nav}
              navStart={row().start}
              onClose={() => {
                props.setSelectedId(null);
                scroller?.focus();
              }}
              onCopyCurl={props.onCopyCurl}
              onAsk={(r) => props.onAsk(r, row().nav)}
            />
          )}
        </Show>
      </div>
    </div>
  );
};

const NavSeparator: Component<{ section: Section<NetRequest>; top: number }> = (p) => (
  <div
    role="separator"
    aria-label={p.section.nav ? navLabel(p.section.nav) : t('devtools.nav.unknown')}
    data-devtools-nav={p.section.navId}
    data-nav-kind={p.section.nav?.kind ?? 'unknown'}
    title={p.section.nav?.url}
    style={{
      position: 'absolute',
      top: `${p.top}px`,
      left: '0',
      right: '0',
      height: `${ROW_HEIGHT}px`,
      display: 'flex',
      'align-items': 'center',
      gap: '8px',
      padding: '0 8px',
      'box-sizing': 'border-box',
      'font-size': '10px',
      'font-weight': '600',
      color: 'var(--horizon)',
      background: 'color-mix(in srgb, var(--horizon) 7%, transparent)',
      'border-top': '1px solid color-mix(in srgb, var(--horizon) 35%, transparent)',
      'white-space': 'nowrap',
      overflow: 'hidden',
    }}
  >
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
    <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{p.section.nav ? navLabel(p.section.nav) : t('devtools.nav.unknown')}</span>
  </div>
);

const ReqRow: Component<{
  row: Extract<Row, { kind: 'req' }>;
  top: number;
  columns: string;
  compact: boolean;
  selected: boolean;
  id: string;
  onSelect: () => void;
}> = (p) => {
  const r = () => p.row.req;
  const tone = () => statusTone(r());
  const color = () => toneColor(tone());
  const bad = () => tone() === 'error' || tone() === 'failed' || tone() === 'warn';
  const bar = () => waterfallBar(r(), p.row.start, p.row.end);
  const timeTip = () => t('devtools.since_nav', { rel: formatSinceNav(r().startTs, p.row.start), abs: formatClockMs(r().startTs) });
  const label = () =>
    `${r().method.toUpperCase()} ${requestPath(r().url)}, ${statusLabel(r())}, ${r().kind}${r().sizeBytes != null ? `, ${formatBytes(r().sizeBytes)}` : ''}${r().durationMs != null ? `, ${formatDuration(r().durationMs!)}` : ''}`;
  return (
    <div
      role="option"
      id={p.id}
      aria-selected={p.selected ? 'true' : 'false'}
      aria-label={label()}
      data-devtools-req={r().id}
      data-tone={tone()}
      data-pending={r().pending ? 'true' : undefined}
      onClick={() => p.onSelect()}
      style={{
        position: 'absolute',
        top: `${p.top}px`,
        left: '0',
        right: '0',
        height: `${ROW_HEIGHT}px`,
        display: 'grid',
        'grid-template-columns': p.columns,
        gap: '8px',
        padding: '0 8px',
        'box-sizing': 'border-box',
        'align-items': 'center',
        'font-size': '11px',
        cursor: 'pointer',
        'border-top': '1px solid var(--border-subtle)',
        background: p.selected ? 'var(--accent-bg)' : bad() ? `color-mix(in srgb, ${color()} 7%, transparent)` : 'transparent',
        color: bad() ? color() : 'var(--text-primary)',
      }}
    >
      <span class="mono" style={{ 'font-weight': '700', 'font-size': '10.5px', overflow: 'hidden' }}>{r().method.toUpperCase()}</span>
      <span class="mono" title={r().url} style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{requestPath(r().url)}</span>
      <span class="mono" data-devtools-req-status style={{ color: color(), 'font-weight': '700', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{statusLabel(r())}</span>
      <Show when={!p.compact}>
        <span class="mono" style={{ color: 'var(--text-muted)', 'font-size': '10.5px' }}>{TYPE_LABEL[r().kind] ?? r().kind}</span>
        <span class="mono" style={{ color: 'var(--text-secondary)', 'text-align': 'right', 'font-size': '10.5px' }}>{formatBytes(r().sizeBytes)}</span>
        <span title={timeTip()} style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'min-width': '0' }}>
          <span class="mono" data-devtools-req-time style={{ width: '46px', 'flex-shrink': '0', 'font-size': '10.5px', color: 'var(--text-secondary)', 'text-align': 'right' }}>
            {r().durationMs != null ? formatDuration(r().durationMs!) : '…'}
          </span>
          <span aria-hidden="true" style={{ position: 'relative', flex: '1', height: '6px', 'min-width': '30px', background: 'var(--surface-2)', 'border-radius': '3px', overflow: 'hidden' }}>
            <span
              data-devtools-waterfall
              style={{
                position: 'absolute',
                top: '0',
                bottom: '0',
                left: `${bar().left}%`,
                width: `${bar().width}%`,
                'min-width': '2px',
                background: r().pending ? 'var(--text-muted)' : bad() ? color() : 'var(--horizon)',
                opacity: r().pending ? '0.6' : '1',
                'border-radius': '3px',
              }}
            />
          </span>
        </span>
      </Show>
    </div>
  );
};
