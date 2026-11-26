/**
 * The "Network" tab: filters, a virtualized table (one fixed-height row per
 * request, a separator per navigation) and, for the selected request, the
 * detail pane beside it.
 *
 * Virtualized because a busy page makes thousands of requests and every one
 * is a row: only the rows in view (plus an overscan) are in the DOM, and
 * `<Index>` reuses their nodes while scrolling. The list sticks to the bottom
 * while the user is at the bottom, like a live log.
 *
 * Readability: a summary bar on top ("12 peticiones · 2 errores · 1 lenta ·
 * 1,6 MB · 3,2 s"; errors and slow are shortcuts to their filters), a status
 * pill with the reason phrase, the duration coloured against the user's
 * `slowApiMs`, and the action that started a request inline ("← Pagar").
 * Runs of navigations with no request under the filter fold into one line.
 */

import { type Accessor, type Component, type JSX, For, Index, Match, Show, Switch, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';

import { t } from '../../../i18n';
import type { NavMark, NetRequest } from '../../../lib/commands';
import {
  DEFAULT_NET_FILTER,
  NET_TYPE_FILTERS,
  type NetFilter,
  type Section,
  actionText,
  collapseEmptySections,
  countLabel,
  durationColor,
  durationTone,
  emptySectionLabel,
  formatBytes,
  formatClockMs,
  formatDuration,
  formatSinceNav,
  gapLabel,
  matchesNetFilter,
  navLabel,
  netSummary,
  requestPath,
  sectionSpan,
  sectionsByNav,
  statusLabel,
  statusPillText,
  statusTone,
  timingSegments,
  timingTitle,
  toneColor,
  waterfallBar,
} from '../../../lib/devtools';
import type { ActivityState } from '../../../lib/devtools';
import { RequestDetail } from './RequestDetail';
import { EmptyState, NavGap, NavLine, SMALL_BTN, TEXT_INPUT, chipStyle } from './shared';

export const ROW_HEIGHT = 28;
const OVERSCAN = 10;

type Row =
  | { kind: 'nav'; key: string; section: Section<NetRequest> }
  | { kind: 'gap'; key: string; navs: NavMark[] }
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
  /** A detail tab an agent asked for (`devtools_show`), for that request. */
  detailFocus?: Accessor<{ id: string; tab: 'timing' | 'response'; seq: number } | null>;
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

  const shownRequests = createMemo(() => sections().flatMap((s) => s.items));
  const shownCount = () => shownRequests().length;
  const totalCount = () => props.state().requests.length;
  const summary = createMemo(() => netSummary(shownRequests(), f().slowMs));
  const filtered = () => {
    const x = f();
    return x.text.trim() !== '' || x.type !== 'all' || x.errorsOnly || x.slowOnly;
  };

  /** Nothing to list under the filter: the empty state replaces the separators. */
  const rows = createMemo<Row[]>(() => {
    if (shownCount() === 0) return [];
    const out: Row[] = [];
    for (const run of collapseEmptySections(sections())) {
      if (run.kind === 'gap') {
        out.push({ kind: 'gap', key: run.key, navs: run.navs });
        continue;
      }
      const s = run.section;
      out.push({ kind: 'nav', key: `nav:${s.navId}`, section: s });
      const span = sectionSpan(s);
      for (const r of s.items) out.push({ kind: 'req', key: r.id, req: r, nav: s.nav, start: span.start, end: span.end });
    }
    return out;
  });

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

  // A selection made elsewhere (a Problems card's "Show in Network") scrolls to it.
  createEffect(
    on(props.selectedId, (id) => {
      if (!id) return;
      const i = rows().findIndex((r) => r.kind === 'req' && r.req.id === id);
      if (i >= 0) requestAnimationFrame(() => reveal(i));
    }),
  );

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
  const columns = () =>
    compact() ? '46px minmax(0,1fr) minmax(0,104px)' : '46px minmax(0,1fr) minmax(0,168px) 40px 60px 58px minmax(40px,130px)';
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

      {/* Summary */}
      <div
        data-devtools-net-summary
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '10px',
          padding: '4px 10px',
          'font-size': '11px',
          color: 'var(--text-secondary)',
          background: 'var(--surface-1)',
          'border-bottom': '1px solid var(--border-subtle)',
          'flex-shrink': '0',
          'white-space': 'nowrap',
          overflow: 'hidden',
        }}
      >
        <span data-devtools-net-count style={{ 'font-weight': '700', color: 'var(--text-primary)' }}>
          {filtered()
            ? t('devtools.net.count', { shown: String(shownCount()), total: String(totalCount()) })
            : countLabel('devtools.net.sum.requests', shownCount())}
        </span>
        <Show when={summary().errors > 0}>
          <SumDot />
          <button
            type="button"
            data-devtools-net-sum-errors
            aria-pressed={f().errorsOnly ? 'true' : 'false'}
            title={t('devtools.net.sum.errors_tip')}
            onClick={() => patch({ errorsOnly: !f().errorsOnly })}
            style={sumButton('var(--red)', f().errorsOnly)}
          >
            {countLabel('devtools.net.sum.errors', summary().errors)}
          </button>
        </Show>
        <Show when={summary().slow > 0}>
          <SumDot />
          <button
            type="button"
            data-devtools-net-sum-slow
            aria-pressed={f().slowOnly ? 'true' : 'false'}
            title={t('devtools.net.sum.slow_tip', { ms: formatDuration(f().slowMs) })}
            onClick={() => patch({ slowOnly: !f().slowOnly })}
            style={sumButton('var(--amber)', f().slowOnly)}
          >
            {countLabel('devtools.net.sum.slow', summary().slow)}
          </button>
        </Show>
        <Show when={summary().pending > 0}>
          <SumDot />
          <span data-devtools-net-sum-pending style={{ color: 'var(--text-muted)' }}>{countLabel('devtools.net.sum.pending', summary().pending)}</span>
        </Show>
        <Show when={summary().bytes > 0}>
          <SumDot />
          <span class="mono" data-devtools-net-sum-bytes title={t('devtools.net.sum.bytes_tip')}>{formatBytes(summary().bytes)}</span>
        </Show>
        <Show when={summary().spanMs > 0}>
          <SumDot />
          <span class="mono" data-devtools-net-sum-span title={t('devtools.net.sum.span_tip')}>{formatDuration(summary().spanMs)}</span>
        </Show>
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
              padding: '0 10px',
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
              <span style={{ 'text-align': 'right' }}>{t('devtools.net.col.time')}</span>
              <span />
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
            <Show when={shownCount() === 0 && totalCount() === 0}>
              <EmptyState
                attr="data-devtools-net-empty"
                icon="network"
                title={t('devtools.net.empty_title')}
                hint={t('devtools.net.empty_hint')}
                footnote={props.state().navs.length > 0 ? gapLabel(props.state().navs, 'network') : undefined}
              />
            </Show>
            <Show when={shownCount() === 0 && totalCount() > 0}>
              <EmptyState
                attr="data-devtools-net-empty-filter"
                icon="filter"
                title={t('devtools.net.empty_filter')}
                action={{ label: t('devtools.net.clear_filters'), onClick: () => props.setFilter({ ...DEFAULT_NET_FILTER, slowMs: f().slowMs }) }}
              />
            </Show>
            <div style={{ height: `${rows().length * ROW_HEIGHT}px`, position: 'relative' }}>
              <Index each={visible()}>
                {(row, i) => {
                  const top = () => (range().first + i) * ROW_HEIGHT;
                  return (
                    <Switch>
                      <Match when={row().kind === 'req' ? (row() as Extract<Row, { kind: 'req' }>) : null}>
                        {(rq) => (
                          <ReqRow
                            row={rq()}
                            top={top()}
                            columns={columns()}
                            compact={compact()}
                            slowMs={f().slowMs}
                            selected={props.selectedId() === rq().req.id}
                            id={optionId(rq().req.id)}
                            onSelect={() => props.setSelectedId(props.selectedId() === rq().req.id ? null : rq().req.id)}
                          />
                        )}
                      </Match>
                      <Match when={row().kind === 'gap' ? (row() as Extract<Row, { kind: 'gap' }>) : null}>
                        {(g) => (
                          <div style={{ position: 'absolute', top: `${top()}px`, left: '0', right: '0', height: `${ROW_HEIGHT}px` }}>
                            <NavGap navs={g().navs} label={gapLabel(g().navs, 'network')} />
                          </div>
                        )}
                      </Match>
                      <Match when={row().kind === 'nav' ? (row() as Extract<Row, { kind: 'nav' }>) : null}>
                        {(n) => <NavSeparator section={n().section} top={top()} />}
                      </Match>
                    </Switch>
                  );
                }}
              </Index>
            </div>
          </div>
        </div>

        <Show when={selected()}>
          {(row) => (
            <RequestDetail
              tabId={props.tabId}
              request={row().req}
              nav={row().nav}
              navStart={row().start}
              focusTab={props.detailFocus?.()?.id === row().req.id ? props.detailFocus?.() ?? null : null}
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

const SumDot: Component = () => <span aria-hidden="true" style={{ color: 'var(--text-ghost)' }}>·</span>;

function sumButton(color: string, active: boolean): JSX.CSSProperties {
  return {
    padding: '0 6px',
    height: '18px',
    'border-radius': '999px',
    border: `1px solid ${active ? color : 'transparent'}`,
    background: active ? `color-mix(in srgb, ${color} 16%, transparent)` : 'transparent',
    color,
    'font-size': '11px',
    'font-weight': '700',
    'font-family': 'inherit',
    cursor: 'pointer',
    'margin-inline': '-6px',
  };
}

const NavSeparator: Component<{ section: Section<NetRequest>; top: number }> = (p) => (
  <div style={{ position: 'absolute', top: `${p.top}px`, left: '0', right: '0', height: `${ROW_HEIGHT}px` }}>
    <NavLine
      navId={p.section.navId}
      nav={p.section.nav}
      label={p.section.nav ? (p.section.items.length === 0 ? emptySectionLabel(p.section.nav, 'network') : navLabel(p.section.nav)) : t('devtools.nav.unknown')}
    />
  </div>
);

const ReqRow: Component<{
  row: Extract<Row, { kind: 'req' }>;
  top: number;
  columns: string;
  compact: boolean;
  slowMs: number;
  selected: boolean;
  id: string;
  onSelect: () => void;
}> = (p) => {
  const r = () => p.row.req;
  const tone = () => statusTone(r());
  const color = () => toneColor(tone());
  const bad = () => tone() === 'error' || tone() === 'failed' || tone() === 'warn';
  const bar = () => waterfallBar(r(), p.row.start, p.row.end);
  const dTone = () => durationTone(r().durationMs, p.slowMs);
  const dColor = () => durationColor(dTone());
  const phases = () => (r().pending || bad() ? [] : timingSegments(r().timing));
  const timeTip = () => {
    const base = t('devtools.since_nav', { rel: formatSinceNav(r().startTs, p.row.start), abs: formatClockMs(r().startTs) });
    const detail = timingTitle(r());
    return detail ? `${base}\n${detail}` : base;
  };
  const pill = () => statusPillText(r());
  const label = () =>
    `${r().method.toUpperCase()} ${requestPath(r().url)}, ${pill()}, ${r().kind}${r().sizeBytes != null ? `, ${formatBytes(r().sizeBytes)}` : ''}${r().durationMs != null ? `, ${formatDuration(r().durationMs!)}` : ''}${r().action ? `, ${actionText(r().action!)}` : ''}`;
  return (
    <div
      role="option"
      id={p.id}
      aria-selected={p.selected ? 'true' : 'false'}
      aria-label={label()}
      data-devtools-req={r().id}
      data-tone={tone()}
      data-duration-tone={dTone()}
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
        padding: '0 10px 0 8px',
        'box-sizing': 'border-box',
        'align-items': 'center',
        'font-size': '11.5px',
        cursor: 'pointer',
        'border-top': '1px solid var(--border-subtle)',
        'border-left': `2px solid ${p.selected ? 'var(--accent)' : bad() ? color() : 'transparent'}`,
        background: p.selected ? 'var(--accent-bg)' : bad() ? `color-mix(in srgb, ${color()} 6%, transparent)` : 'transparent',
        color: 'var(--text-primary)',
      }}
    >
      <span class="mono" style={{ 'font-weight': '700', 'font-size': '10.5px', color: bad() ? color() : 'var(--text-secondary)', overflow: 'hidden' }}>{r().method.toUpperCase()}</span>
      <span style={{ display: 'flex', 'align-items': 'baseline', gap: '8px', 'min-width': '0', overflow: 'hidden' }}>
        <span class="mono" title={r().url} style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'min-width': '0', 'flex-shrink': '1' }}>
          {requestPath(r().url)}
        </span>
        <Show when={r().action}>
          {(a) => (
            <span
              data-devtools-req-action
              title={t('devtools.net.action_tip', { action: actionText(a()) })}
              style={{ 'flex-shrink': '0', 'font-size': '10.5px', color: 'var(--text-muted)', 'white-space': 'nowrap', 'max-width': '160px', overflow: 'hidden', 'text-overflow': 'ellipsis' }}
            >
              ← {a().label}
            </span>
          )}
        </Show>
      </span>
      <span style={{ 'min-width': '0', display: 'flex' }}>
        <span
          class="mono"
          data-devtools-req-status
          data-devtools-req-status-text={pill()}
          title={r().failed ? r().failed : pill()}
          style={{
            'max-width': '100%',
            padding: '1px 7px',
            'border-radius': '999px',
            'font-size': '10.5px',
            'font-weight': '700',
            color: color(),
            background: `color-mix(in srgb, ${color()} ${tone() === 'ok' ? '10' : '16'}%, transparent)`,
            overflow: 'hidden',
            'text-overflow': 'ellipsis',
            'white-space': 'nowrap',
          }}
        >
          {r().failed || r().status == null ? statusLabel(r()) : pill()}
        </span>
      </span>
      <Show when={!p.compact}>
        <span class="mono" style={{ color: 'var(--text-muted)', 'font-size': '10.5px' }}>{TYPE_LABEL[r().kind] ?? r().kind}</span>
        <span class="mono" style={{ color: 'var(--text-secondary)', 'text-align': 'right', 'font-size': '10.5px' }}>{formatBytes(r().sizeBytes)}</span>
        <span
          class="mono"
          data-devtools-req-time
          title={timeTip()}
          style={{ 'font-size': '10.5px', color: dColor(), 'font-weight': dTone() === 'normal' ? '400' : '700', 'text-align': 'right', 'white-space': 'nowrap' }}
        >
          {r().durationMs != null ? formatDuration(r().durationMs!) : '…'}
        </span>
        <span aria-hidden="true" title={timeTip()} style={{ position: 'relative', height: '6px', 'min-width': '30px', background: 'var(--surface-2)', 'border-radius': '3px', overflow: 'hidden' }}>
          <span
            data-devtools-waterfall
            style={{
              position: 'absolute',
              top: '0',
              bottom: '0',
              left: `${bar().left}%`,
              width: `${bar().width}%`,
              'min-width': '2px',
              background: r().pending ? 'var(--text-muted)' : bad() ? color() : dTone() !== 'normal' ? dColor() : 'var(--horizon)',
              opacity: r().pending ? '0.6' : '1',
              'border-radius': '3px',
              display: 'flex',
              overflow: 'hidden',
            }}
          >
            {/* The request's phases inside its bar, when the browser gave them. */}
            <For each={phases()}>{(seg) => <span data-timing-segment={seg.key} style={{ width: `${seg.pct}%`, background: seg.color }} />}</For>
          </span>
        </span>
      </Show>
    </div>
  );
};
