/**
 * The "Performance" tab (GitHub #33): how fast the tab's document loaded and
 * renders, readable at a glance.
 *
 * Top to bottom, in one scrolling column (two side by side when there is
 * room):
 *
 *  • **Vitals**: TTFB, FCP, LCP, INP, CLS as tiles coloured good / needs
 *    improvement / poor (green / amber / red), with units, the LCP element,
 *    and what is pending or not supported by the engine — never a 0.
 *  • **Hints**: short plain-language notes ("LCP lento: la imagen hero.png
 *    tarda 3,2 s…").
 *  • **Load timeline**: the navigation's phases (redirect, DNS, connection,
 *    TLS, waiting, download) as a waterfall, with markers for DOM
 *    interactive, DOMContentLoaded, load, FCP and LCP.
 *  • **Weight**: sub-resources by type, heaviest first.
 *  • **History**: the page's last loads (any tab, this session) with
 *    ↑ / ↓ against the previous load and the median, so a change that made it
 *    faster or slower shows. Refetched when a new document of this page
 *    arrives or the shown one changes phase.
 *  • **Documents**: the tab's recent documents; picking one shows it above.
 *
 * Plain DOM inside the drawer, which is laid out beside the native webview,
 * never over it: nothing here is `position: fixed`, so there is nothing for
 * `store/native-occlusion.ts` to hide. Hover details are `title`s.
 *
 * The pure rules are `lib/devtools-perf.ts`.
 */

import { type Accessor, type Component, type JSX, For, Show, createEffect, createMemo, createSignal, on } from 'solid-js';

import { t } from '../../../i18n';
import type { PerfRecord, PerfSample, VitalKey } from '../../../lib/commands';
import { countLabel, formatBytes, formatClock, formatDuration, requestPath } from '../../../lib/devtools';
import {
  type HistoryMetric,
  type HintTone,
  VITAL_KEYS,
  compareLoad,
  describeLcpElement,
  latestRecord,
  navTimeline,
  pageKey,
  perfHints,
  phaseLabel,
  rateValue,
  ratingColor,
  ratingLabel,
  resourceTypeLabel,
  resourcesByWeight,
  sampleIsRecord,
  sampleValue,
  totalTransfer,
  trendColor,
  trendOf,
  trendText,
  vitalRating,
  vitalText,
  vitalValue,
} from '../../../lib/devtools-perf';
import { formatNumber } from '../../../lib/format-locale';
import { loadPerfHistory, perfHistoryOf } from '../../../store/devtools-activity';
import { ASK_BTN, EmptyState, MUTED_NOTE, SECTION_LABEL, SMALL_BTN } from './shared';

const CARD: JSX.CSSProperties = {
  border: '1px solid var(--border-subtle)',
  'border-radius': '8px',
  background: 'var(--surface-1)',
  padding: '8px 10px',
  'min-width': '0',
  'box-sizing': 'border-box',
};

const PHASE_COLOR: Record<string, string> = {
  redirect: 'var(--text-muted)',
  dns: 'var(--tangerine)',
  connect: 'var(--amber)',
  tls: 'var(--accent)',
  wait: 'var(--green)',
  download: 'var(--horizon)',
};

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const PerfView: Component<{
  tabId: string;
  records: Accessor<readonly PerfRecord[]>;
  loading: boolean;
  onClear: () => void;
  onAsk: (r: PerfRecord, history: readonly PerfSample[]) => void;
}> = (props) => {
  /** The document the user picked in "Documents"; `null` follows the current one. */
  const [pickedId, setPickedId] = createSignal<string | null>(null);
  const latest = createMemo(() => latestRecord(props.records()));
  const shown = createMemo<PerfRecord | null>(() => {
    const id = pickedId();
    return (id ? props.records().find((r) => r.id === id) : null) ?? latest();
  });
  const isLatest = () => !!shown() && shown()!.id === latest()?.id;
  const history = createMemo(() => perfHistoryOf(shown()?.url));

  // Refetch the page's loads when a document of this page appears or changes phase.
  const historyKey = createMemo(() => {
    const s = shown();
    if (!s) return '';
    const key = pageKey(s.url);
    const mine = props.records().filter((r) => pageKey(r.url) === key);
    return `${key}|${mine.map((r) => `${r.id}:${r.phase}`).join(',')}`;
  });
  createEffect(
    on(historyKey, (key) => {
      const s = shown();
      if (key && s) void loadPerfHistory(s.url);
    }),
  );

  return (
    <div data-devtools-perf style={{ display: 'flex', 'flex-direction': 'column', height: '100%', 'min-height': '0' }}>
      <Show
        when={shown()}
        fallback={
          <Show when={!props.loading} fallback={<div style={{ padding: '16px 12px', ...MUTED_NOTE }}>{t('common.loading')}</div>}>
            <EmptyState attr="data-devtools-perf-empty" icon="perf" title={t('devtools.perf.empty_title')} hint={t('devtools.perf.empty_hint')} />
          </Show>
        }
      >
        {(rec) => (
          <>
            <PerfToolbar
              record={rec()}
              isLatest={isLatest()}
              onLatest={() => setPickedId(null)}
              onAsk={() => props.onAsk(rec(), history())}
              onClear={() => {
                setPickedId(null);
                props.onClear();
              }}
            />
            <div data-devtools-perf-scroll style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', padding: '8px', display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
              <VitalTiles record={rec()} />
              <HintList record={rec()} />
              <div style={{ display: 'grid', 'grid-template-columns': 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: '8px' }}>
                <TimelineCard record={rec()} />
                <WeightCard record={rec()} />
              </div>
              <HistoryCard tabId={props.tabId} record={rec()} samples={history()} />
              <DocumentsCard records={props.records()} shownId={rec().id} latestId={latest()?.id ?? null} onPick={(id) => setPickedId(id === latest()?.id ? null : id)} />
            </div>
          </>
        )}
      </Show>
    </div>
  );
};

/* ── Toolbar ──────────────────────────────────────────────────────────────── */

const PHASE_BADGE: Record<PerfRecord['phase'], string> = {
  loading: 'var(--amber)',
  loaded: 'var(--green)',
  final: 'var(--text-muted)',
};

export const PhaseBadge: Component<{ phase: PerfRecord['phase'] }> = (p) => (
  <span
    data-devtools-perf-phase={p.phase}
    title={t(`devtools.perf.phase_tip.${p.phase}`)}
    style={{
      display: 'inline-flex',
      'align-items': 'center',
      gap: '4px',
      padding: '0 7px',
      height: '18px',
      'border-radius': '999px',
      'font-size': '10px',
      'font-weight': '700',
      color: PHASE_BADGE[p.phase],
      background: `color-mix(in srgb, ${PHASE_BADGE[p.phase]} 14%, transparent)`,
      'white-space': 'nowrap',
      'flex-shrink': '0',
    }}
  >
    <Show when={p.phase === 'loading'}>
      <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: 'currentColor' }} />
    </Show>
    {phaseLabel(p.phase)}
  </span>
);

const PerfToolbar: Component<{ record: PerfRecord; isLatest: boolean; onLatest: () => void; onAsk: () => void; onClear: () => void }> = (p) => (
  <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', padding: '4px 8px', 'flex-wrap': 'wrap', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
    <span data-devtools-perf-which style={{ 'font-size': '11px', 'font-weight': '700', color: p.isLatest ? 'var(--text-primary)' : 'var(--amber)', 'white-space': 'nowrap' }}>
      {t(p.isLatest ? 'devtools.perf.current' : 'devtools.perf.previous')}
    </span>
    <span class="mono" data-devtools-perf-url title={p.record.url} style={{ 'font-size': '11px', color: 'var(--text-secondary)', flex: '1 1 120px', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
      {requestPath(p.record.url)}
    </span>
    <PhaseBadge phase={p.record.phase} />
    <Show when={!p.isLatest}>
      <button type="button" data-devtools-perf-latest onClick={() => p.onLatest()} style={SMALL_BTN}>
        {t('devtools.perf.show_current')}
      </button>
    </Show>
    <button type="button" data-devtools-perf-ask title={t('devtools.perf.ask_tip')} onClick={() => p.onAsk()} style={ASK_BTN}>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      </svg>
      {t('devtools.ask')}
    </button>
    <button type="button" data-devtools-perf-clear title={t('devtools.perf.clear_tip')} onClick={() => p.onClear()} style={SMALL_BTN}>
      {t('devtools.clear')}
    </button>
  </div>
);

/* ── Vitals ───────────────────────────────────────────────────────────────── */

const VitalTiles: Component<{ record: PerfRecord }> = (p) => (
  <div data-devtools-perf-vitals role="list" style={{ display: 'grid', 'grid-template-columns': 'repeat(auto-fill, minmax(min(124px, 100%), 1fr))', gap: '6px' }}>
    <For each={VITAL_KEYS}>{(key) => <VitalTile vkey={key} record={p.record} />}</For>
  </div>
);

const VitalTile: Component<{ vkey: VitalKey; record: PerfRecord }> = (p) => {
  const v = () => p.record.vitals[p.vkey];
  const rating = () => vitalRating(p.vkey, v());
  const color = () => ratingColor(rating());
  const status = () => (rating() ? 'measured' : (v()?.status ?? 'unsupported'));
  const lcpEl = () => (p.vkey === 'lcp' && rating() ? describeLcpElement(p.record.lcpElement) : null);
  const inpNote = () => (p.vkey === 'inp' && rating() && p.record.interactions > 0 ? countLabel('devtools.perf.interactions', p.record.interactions) : null);
  return (
    <div
      role="listitem"
      data-devtools-vital={p.vkey}
      data-status={status()}
      data-rating={rating() ?? undefined}
      title={t(`devtools.perf.vital_tip.${p.vkey}`)}
      style={{
        ...CARD,
        padding: '6px 8px 7px 9px',
        'border-left': `3px solid ${rating() ? color() : 'var(--border-default)'}`,
        display: 'flex',
        'flex-direction': 'column',
        gap: '2px',
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'baseline', gap: '6px', 'min-width': '0' }}>
        <span style={{ 'font-size': '11px', 'font-weight': '800', color: 'var(--text-primary)' }}>{t(`devtools.perf.vital.${p.vkey}`)}</span>
        <span style={{ 'font-size': '10px', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'min-width': '0' }}>{t(`devtools.perf.vital_name.${p.vkey}`)}</span>
      </div>
      <Show
        when={rating()}
        fallback={
          <span
            data-devtools-vital-value
            style={{ 'font-size': '11px', 'font-style': status() === 'unsupported' ? 'italic' : 'normal', color: 'var(--text-muted)', 'line-height': '1.35', 'min-height': '22px', display: 'flex', 'align-items': 'center' }}
          >
            {vitalText(p.vkey, v())}
          </span>
        }
      >
        {(r) => (
          <div style={{ display: 'flex', 'align-items': 'baseline', gap: '6px', 'flex-wrap': 'wrap' }}>
            <span class="mono" data-devtools-vital-value style={{ 'font-size': '17px', 'font-weight': '700', color: color(), 'line-height': '22px' }}>
              {vitalText(p.vkey, v())}
            </span>
            <span data-devtools-vital-rating style={{ 'font-size': '10px', 'font-weight': '700', color: color() }}>{cap(ratingLabel(r()))}</span>
          </div>
        )}
      </Show>
      <Show when={lcpEl()}>
        {(el) => (
          <span data-devtools-vital-lcp-el title={p.record.lcpElement} style={{ 'font-size': '10px', color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {cap(el())}
          </span>
        )}
      </Show>
      <Show when={inpNote()}>
        {(n) => <span style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>{n()}</span>}
      </Show>
    </div>
  );
};

/* ── Hints ────────────────────────────────────────────────────────────────── */

const HINT_COLOR: Record<HintTone, string> = { poor: 'var(--red)', warn: 'var(--amber)', info: 'var(--horizon)', good: 'var(--green)' };

const HintList: Component<{ record: PerfRecord }> = (p) => {
  const hints = createMemo(() => perfHints(p.record));
  return (
    <Show when={hints().length > 0}>
      <ul data-devtools-perf-hints style={{ ...CARD, margin: '0', padding: '6px 10px', 'list-style': 'none', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
        <For each={hints()}>
          {(h) => (
            <li data-devtools-perf-hint={h.key} data-tone={h.tone} style={{ display: 'flex', gap: '7px', 'align-items': 'flex-start', 'font-size': '11.5px', color: 'var(--text-primary)', 'line-height': '1.45' }}>
              <span aria-hidden="true" style={{ 'margin-top': '5px', width: '7px', height: '7px', 'border-radius': '50%', background: HINT_COLOR[h.tone], 'flex-shrink': '0' }} />
              <span style={{ 'min-width': '0', 'overflow-wrap': 'anywhere' }}>{h.text}</span>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
};

/* ── Load timeline ────────────────────────────────────────────────────────── */

const TRACK_ROW: JSX.CSSProperties = {
  display: 'grid',
  'grid-template-columns': 'minmax(64px, 104px) minmax(40px, 1fr) 52px',
  gap: '6px',
  'align-items': 'center',
  'font-size': '10.5px',
  'min-height': '15px',
};

const TimelineCard: Component<{ record: PerfRecord }> = (p) => {
  const tl = createMemo(() => navTimeline(p.record));
  const pct = (ms: number) => Math.min(100, Math.max(0, (ms / tl().span) * 100));
  const markColor = (key: string) => {
    if (key === 'fcp' || key === 'lcp') return ratingColor(vitalRating(key, p.record.vitals[key]));
    return 'var(--text-secondary)';
  };
  return (
    <section data-devtools-perf-timeline style={CARD} aria-label={t('devtools.perf.timeline')}>
      <div style={SECTION_LABEL}>{t('devtools.perf.timeline')}</div>
      <Show when={tl().phases.length + tl().marks.length > 0} fallback={<div style={MUTED_NOTE}>{t(p.record.navigation ? 'devtools.perf.timeline_pending' : 'devtools.perf.no_nav_timing')}</div>}>
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
          <For each={tl().phases}>
            {(ph) => (
              <div data-devtools-perf-phase-row={ph.key} style={TRACK_ROW} title={`${t(`devtools.perf.nav_phase.${ph.key}`)}: ${formatDuration(ph.ms)}`}>
                <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{t(`devtools.perf.nav_phase.${ph.key}`)}</span>
                <span style={{ position: 'relative', height: '8px', background: 'var(--surface-2)', 'border-radius': '3px' }}>
                  <span
                    style={{
                      position: 'absolute',
                      top: '0',
                      bottom: '0',
                      left: `${pct(ph.start)}%`,
                      width: `${Math.max(0.8, pct(ph.ms))}%`,
                      'min-width': '2px',
                      background: PHASE_COLOR[ph.key],
                      'border-radius': '3px',
                    }}
                  />
                </span>
                <span class="mono" style={{ 'text-align': 'right', color: 'var(--text-primary)' }}>{formatDuration(ph.ms)}</span>
              </div>
            )}
          </For>
          <Show when={tl().phases.length > 0 && tl().marks.length > 0}>
            <div aria-hidden="true" style={{ height: '1px', background: 'var(--border-subtle)', margin: '3px 0' }} />
          </Show>
          <For each={tl().marks}>
            {(m) => (
              <div data-devtools-perf-mark={m.key} style={TRACK_ROW} title={`${t(`devtools.perf.mark.${m.key}`)}: ${formatDuration(m.at)}`}>
                <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{t(`devtools.perf.mark.${m.key}`)}</span>
                <span style={{ position: 'relative', height: '10px' }}>
                  <span aria-hidden="true" style={{ position: 'absolute', top: '4px', left: '0', width: `${pct(m.at)}%`, height: '2px', background: 'var(--surface-2)' }} />
                  <span aria-hidden="true" style={{ position: 'absolute', top: '0', bottom: '0', left: `calc(${pct(m.at)}% - 1px)`, width: '2px', background: markColor(m.key), 'border-radius': '1px' }} />
                </span>
                <span class="mono" style={{ 'text-align': 'right', color: markColor(m.key) === 'var(--text-secondary)' ? 'var(--text-primary)' : markColor(m.key) }}>{formatDuration(m.at)}</span>
              </div>
            )}
          </For>
          <div style={{ ...TRACK_ROW, 'font-size': '9.5px', color: 'var(--text-ghost)' }} aria-hidden="true">
            <span />
            <span style={{ display: 'flex', 'justify-content': 'space-between' }}>
              <span>0</span>
              <span class="mono">{formatDuration(tl().span)}</span>
            </span>
            <span />
          </div>
        </div>
        <Show when={p.record.navigation?.protocol}>
          {(proto) => <div style={{ ...MUTED_NOTE, 'margin-top': '4px' }}>{t('devtools.perf.protocol', { protocol: proto() })}</div>}
        </Show>
      </Show>
    </section>
  );
};

/* ── Weight ───────────────────────────────────────────────────────────────── */

const WeightCard: Component<{ record: PerfRecord }> = (p) => {
  const types = createMemo(() => resourcesByWeight(p.record));
  const doc = () => p.record.navigation?.transferBytes ?? 0;
  const max = createMemo(() => Math.max(1, doc(), ...types().map((x) => x.transferBytes || x.decodedBytes)));
  const row = (label: string, count: number | null, bytes: number, decoded: number, attr: string, restricted = 0): JSX.Element => (
    <div
      data-devtools-perf-type={attr}
      title={`${label}: ${formatBytes(bytes)} ${t('devtools.perf.transferred')} · ${formatBytes(decoded)} ${t('devtools.perf.decoded')}${restricted ? ` · ${t('devtools.perf.summary.restricted', { n: String(restricted) })}` : ''}`}
      style={{ display: 'grid', 'grid-template-columns': 'minmax(60px, 96px) 28px minmax(30px, 1fr) 56px', gap: '6px', 'align-items': 'center', 'font-size': '10.5px', padding: '1px 0' }}
    >
      <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{label}</span>
      <span class="mono" style={{ color: 'var(--text-muted)', 'text-align': 'right' }}>{count == null ? '' : `×${formatNumber(count)}`}</span>
      <span style={{ height: '6px', 'border-radius': '3px', background: 'var(--surface-2)', overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: `${Math.max(2, ((bytes || decoded) / max()) * 100)}%`, background: 'var(--horizon)', opacity: bytes ? '1' : '0.45', 'border-radius': '3px' }} />
      </span>
      <span class="mono" style={{ 'text-align': 'right', color: 'var(--text-primary)' }}>{bytes ? formatBytes(bytes) : decoded ? formatBytes(decoded) : '—'}</span>
    </div>
  );
  return (
    <section data-devtools-perf-weight style={CARD} aria-label={t('devtools.perf.weight')}>
      <div style={{ display: 'flex', 'align-items': 'baseline', gap: '8px', 'flex-wrap': 'wrap' }}>
        <div style={{ ...SECTION_LABEL, margin: '0' }}>{t('devtools.perf.weight')}</div>
        <span data-devtools-perf-weight-total style={{ 'font-size': '11px', 'font-weight': '700', color: 'var(--text-primary)' }}>
          {t('devtools.perf.summary.weight', { bytes: formatBytes(totalTransfer(p.record)), n: formatNumber(p.record.resources?.count ?? 0) })}
        </span>
      </div>
      <div style={{ 'margin-top': '5px' }}>
        <Show when={p.record.navigation}>{(n) => row(t('devtools.perf.document'), null, n().transferBytes, n().decodedBytes, 'document')}</Show>
        <For each={types()}>{(x) => row(resourceTypeLabel(x.initiatorType), x.count, x.transferBytes, x.decodedBytes, x.initiatorType, x.restricted)}</For>
        <Show when={types().length === 0 && !p.record.navigation}>
          <div style={MUTED_NOTE}>{t('devtools.perf.no_resources')}</div>
        </Show>
      </div>
      <Show when={(p.record.resources?.restricted ?? 0) > 0}>
        <div data-devtools-perf-restricted role="note" style={{ ...MUTED_NOTE, 'margin-top': '5px', 'line-height': '1.4' }}>
          {t('devtools.perf.restricted_note', { n: formatNumber(p.record.resources.restricted) })}
        </div>
      </Show>
    </section>
  );
};

/* ── History ──────────────────────────────────────────────────────────────── */

const Sparkline: Component<{ values: number[] }> = (p) => {
  const W = 84;
  const H = 18;
  const points = () => {
    const v = p.values;
    const max = Math.max(...v);
    const min = Math.min(...v);
    const span = Math.max(1, max - min);
    return v.map((x, i) => `${((i / Math.max(1, v.length - 1)) * (W - 4) + 2).toFixed(1)},${(H - 2 - ((x - min) / span) * (H - 4)).toFixed(1)}`).join(' ');
  };
  return (
    <svg data-devtools-perf-sparkline width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" style={{ 'flex-shrink': '0' }}>
      <polyline points={points()} fill="none" stroke="var(--horizon)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
    </svg>
  );
};

const HISTORY_COLS: { key: HistoryMetric | 'ttfb'; vital: VitalKey | null }[] = [
  { key: 'ttfb', vital: 'ttfb' },
  { key: 'fcp', vital: 'fcp' },
  { key: 'lcp', vital: 'lcp' },
  { key: 'load', vital: null },
];

function cellValue(s: PerfSample, key: HistoryMetric | 'ttfb'): number | null {
  return key === 'ttfb' ? vitalValue(s.vitals?.ttfb) : sampleValue(s, key);
}

const HistoryCard: Component<{ tabId: string; record: PerfRecord; samples: readonly PerfSample[] }> = (p) => {
  const index = createMemo(() => {
    const i = p.samples.findIndex((s) => sampleIsRecord(s, p.record, p.tabId));
    return i >= 0 ? i : 0;
  });
  const comparison = createMemo(() => compareLoad(p.samples, index()));
  /** Oldest first, for the sparkline. */
  const lcpSeries = createMemo(() =>
    [...p.samples]
      .reverse()
      .map((s) => sampleValue(s, 'lcp'))
      .filter((x): x is number => x != null),
  );
  const th: JSX.CSSProperties = { 'text-align': 'right', padding: '2px 6px', 'font-weight': '700', color: 'var(--text-muted)', 'font-size': '9.5px', 'text-transform': 'uppercase', 'letter-spacing': '0.04em', 'white-space': 'nowrap' };
  const td: JSX.CSSProperties = { 'text-align': 'right', padding: '2px 6px', 'white-space': 'nowrap' };
  return (
    <section data-devtools-perf-history style={CARD} aria-label={t('devtools.perf.history')}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
        <div style={{ ...SECTION_LABEL, margin: '0' }}>{t('devtools.perf.history')}</div>
        <Show when={lcpSeries().length > 1}>
          <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'font-size': '10px', color: 'var(--text-muted)' }}>
            LCP <Sparkline values={lcpSeries()} />
          </span>
        </Show>
      </div>
      <Show when={p.samples.length > 1} fallback={<div data-devtools-perf-history-empty style={{ ...MUTED_NOTE, 'margin-top': '4px' }}>{t('devtools.perf.history_empty')}</div>}>
        <Show when={comparison().length > 0}>
          <div data-devtools-perf-compare style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap', margin: '5px 0 4px' }}>
            <For each={comparison()}>
              {(c) => (
                <span
                  data-devtools-perf-trend={c.metric}
                  data-trend={c.trend}
                  title={t('devtools.perf.vs_median_tip', { n: String(c.over), median: formatDuration(c.median) })}
                  style={{
                    'font-size': '10.5px',
                    'font-weight': '700',
                    padding: '1px 7px',
                    'border-radius': '999px',
                    color: trendColor(c.trend),
                    background: `color-mix(in srgb, ${trendColor(c.trend)} 12%, transparent)`,
                    'white-space': 'nowrap',
                  }}
                >
                  {t(`devtools.perf.trend.${c.trend}`, { metric: t(`devtools.perf.metric.${c.metric}`), pct: trendText(c.value, c.median).replace(/^[↑↓]\s*/, '') })}
                </span>
              )}
            </For>
          </div>
        </Show>
        <div style={{ 'overflow-x': 'auto' }}>
          <table data-devtools-perf-history-table class="mono" style={{ 'border-collapse': 'collapse', 'font-size': '10.5px', width: '100%' }}>
            <thead>
              <tr style={{ 'border-bottom': '1px solid var(--border-subtle)' }}>
                <th scope="col" style={{ ...th, 'text-align': 'left' }}>{t('devtools.perf.col.load')}</th>
                <For each={HISTORY_COLS}>{(c) => <th scope="col" style={th}>{t(`devtools.perf.metric.${c.key}`)}</th>}</For>
                <th scope="col" style={th}>{t('devtools.perf.col.weight')}</th>
              </tr>
            </thead>
            <tbody>
              <For each={p.samples}>
                {(s, i) => {
                  const mine = () => sampleIsRecord(s, p.record, p.tabId);
                  const prev = () => p.samples[i() + 1];
                  return (
                    <tr data-devtools-perf-sample={s.seq} data-current={mine() ? 'true' : undefined} style={{ 'border-top': '1px solid var(--border-subtle)', background: mine() ? 'var(--accent-bg)' : 'transparent' }}>
                      <td style={{ ...td, 'text-align': 'left', color: 'var(--text-secondary)' }} title={s.url}>
                        {formatClock(s.ts)}
                        <Show when={mine()}>
                          <span style={{ color: 'var(--accent-text)', 'font-weight': '700', 'margin-left': '5px', 'font-family': 'inherit' }}>{t('devtools.perf.this_load')}</span>
                        </Show>
                        <Show when={s.tabId !== p.tabId}>
                          <span title={t('devtools.perf.other_tab_tip')} style={{ color: 'var(--text-ghost)', 'margin-left': '5px' }}>{t('devtools.perf.other_tab')}</span>
                        </Show>
                      </td>
                      <For each={HISTORY_COLS}>
                        {(c) => {
                          const v = () => cellValue(s, c.key);
                          const before = () => (prev() ? cellValue(prev()!, c.key) : null);
                          const color = () => {
                            const x = v();
                            if (x == null || !c.vital) return 'var(--text-primary)';
                            return ratingColor(vitalRating(c.vital, s.vitals?.[c.vital]) ?? rateValue(c.vital, x));
                          };
                          return (
                            <td style={{ ...td, color: color() }}>
                              {v() != null ? formatDuration(v()!) : '—'}
                              <Show when={v() != null && before() != null}>
                                <span
                                  data-devtools-perf-delta={c.key}
                                  title={t('devtools.perf.vs_previous_tip', { value: formatDuration(before()!) })}
                                  style={{ 'margin-left': '4px', color: trendColor(trendOf(v()!, before()!)), 'font-size': '9.5px' }}
                                >
                                  {trendText(v()!, before()!)}
                                </span>
                              </Show>
                            </td>
                          );
                        }}
                      </For>
                      <td style={{ ...td, color: 'var(--text-secondary)' }} title={countLabel('devtools.perf.resources', s.resourceCount)}>{formatBytes(s.transferBytes)}</td>
                    </tr>
                  );
                }}
              </For>
            </tbody>
          </table>
        </div>
        <div style={{ ...MUTED_NOTE, 'margin-top': '4px' }}>{t('devtools.perf.history_note')}</div>
      </Show>
    </section>
  );
};

/* ── Documents of this tab ────────────────────────────────────────────────── */

const DocumentsCard: Component<{ records: readonly PerfRecord[]; shownId: string; latestId: string | null; onPick: (id: string) => void }> = (p) => {
  const newestFirst = createMemo(() => [...p.records].reverse());
  return (
    <Show when={p.records.length > 1}>
      <section data-devtools-perf-docs style={CARD} aria-label={t('devtools.perf.documents')}>
        <div style={SECTION_LABEL}>{t('devtools.perf.documents')}</div>
        <ul style={{ margin: '0', padding: '0', 'list-style': 'none' }}>
          <For each={newestFirst()}>
            {(r) => {
              const lcp = () => vitalValue(r.vitals.lcp);
              const selected = () => r.id === p.shownId;
              return (
                <li>
                  <button
                    type="button"
                    data-devtools-perf-doc={r.id}
                    aria-current={selected() ? 'true' : undefined}
                    onClick={() => p.onPick(r.id)}
                    style={{
                      display: 'grid',
                      'grid-template-columns': '58px minmax(0, 1fr) auto 64px',
                      gap: '8px',
                      'align-items': 'center',
                      width: '100%',
                      padding: '3px 6px',
                      border: 'none',
                      'border-left': `2px solid ${selected() ? 'var(--accent)' : 'transparent'}`,
                      'border-radius': '4px',
                      background: selected() ? 'var(--accent-bg)' : 'transparent',
                      color: 'var(--text-primary)',
                      'font-family': 'inherit',
                      'font-size': '10.5px',
                      'text-align': 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <span class="mono" style={{ color: 'var(--text-muted)' }}>{formatClock(r.ts)}</span>
                    <span class="mono" title={r.url} style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                      {requestPath(r.url)}
                      <Show when={r.id === p.latestId}>
                        <span style={{ 'margin-left': '6px', color: 'var(--accent-text)', 'font-weight': '700', 'font-family': 'inherit' }}>{t('devtools.perf.current_short')}</span>
                      </Show>
                    </span>
                    <PhaseBadge phase={r.phase} />
                    <span class="mono" title="LCP" style={{ 'text-align': 'right', color: ratingColor(vitalRating('lcp', r.vitals.lcp)) }}>
                      {lcp() != null ? `LCP ${formatDuration(lcp()!)}` : '—'}
                    </span>
                  </button>
                </li>
              );
            }}
          </For>
        </ul>
      </section>
    </Show>
  );
};

