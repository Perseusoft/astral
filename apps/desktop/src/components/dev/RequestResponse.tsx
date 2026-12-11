/**
 * The response side of the Requests panel (#173, calmed in #212): the in-flight timer, one summary
 * row (status pill, time, size, target, verdict, export), then Body | Headers | Timing tabs, the
 * assertions and the evidence export result. Repeat statistics and the histogram live in the Timing
 * tab and only appear for more than one run.
 *
 * Everything the server said (body, headers, location) is untrusted: it is rendered as text
 * nodes only, never as markup.
 */

import { type Component, For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';

import { t } from '../../i18n';
import type { RequestPanelRect, RequestRunResult } from '../../lib/commands';
import {
  STATUS_TONE,
  formatBytes,
  formatMs,
  histogramBuckets,
  isWriteMethod,
  lastSegment,
  prettyJson,
  statusFamily,
  statusReason,
  timingBars,
} from '../../lib/requests';
import {
  currentEnvInfo,
  exportEvidence,
  requestsDemo,
  requestsDraft,
  requestsEvidence,
  requestsEvidenceError,
  requestsExporting,
  requestsResult,
  requestsRunError,
  requestsRunStartedAt,
  requestsRunning,
} from '../../store/requests';
import { DownloadIcon } from '../../lib/icons';
import { AnchoredPopover } from './AnchoredPopover';
import { IconButton } from './IconButton';
import { buttonStyle, chipStyle } from './requests-ui';

/** Muted greys of one hue at three strengths: the phases are told apart by weight, not by colour. */
const PHASE_COLOR = {
  dns: 'color-mix(in srgb, var(--text-secondary) 35%, transparent)',
  ttfb: 'color-mix(in srgb, var(--text-secondary) 60%, transparent)',
  download: 'color-mix(in srgb, var(--text-secondary) 85%, transparent)',
} as const;
const tint = (token: string, pct = 14) => `color-mix(in srgb, ${token} ${pct}%, transparent)`;
/** Bodies past this stay plain text: a tree of a huge document is not worth the nodes. */
const TREE_MAX_CHARS = 200_000;
const CHILD_CAP = 200;

/** A foldable JSON value. Strings are text nodes, whatever they contain. */
const JsonNode: Component<{ name?: string; value: unknown; depth: number }> = (props) => {
  const v = () => props.value;
  const isContainer = () => typeof v() === 'object' && v() !== null;
  const entries = (): Array<[string, unknown]> => (Array.isArray(v()) ? (v() as unknown[]).map((x, i) => [String(i), x]) : Object.entries(v() as Record<string, unknown>));
  const label = () => (props.name !== undefined ? `${props.name}: ` : '');
  return (
    <Show
      when={isContainer()}
      fallback={
        <div data-requests-json-leaf style={{ 'padding-left': '14px' }}>
          <span style={{ color: 'var(--text-muted)' }}>{label()}</span>
          <span style={{ color: typeof v() === 'string' ? 'var(--green)' : 'var(--accent-text)' }}>{JSON.stringify(v())}</span>
        </div>
      }
    >
      <details open={props.depth < 2} style={{ 'padding-left': props.depth === 0 ? '0' : '14px' }}>
        <summary style={{ cursor: 'pointer', color: 'var(--text-secondary)' }}>
          {label()}{Array.isArray(v()) ? `[${entries().length}]` : `{${entries().length}}`}
        </summary>
        <For each={entries().slice(0, CHILD_CAP)}>{([k, child]) => <JsonNode name={k} value={child} depth={props.depth + 1} />}</For>
        <Show when={entries().length > CHILD_CAP}>
          <div style={{ 'padding-left': '14px', color: 'var(--text-muted)' }}>{t('requests.more_items', { n: String(entries().length - CHILD_CAP) })}</div>
        </Show>
      </details>
    </Show>
  );
};

const Body: Component<{ text: string }> = (props) => {
  const parsed = createMemo<{ value: unknown } | null>(() => {
    if (props.text.length > TREE_MAX_CHARS || prettyJson(props.text) === null) return null;
    return { value: JSON.parse(props.text) as unknown };
  });
  return (
    <Show
      when={parsed()}
      fallback={<pre data-requests-body-text class="mono" style={{ margin: '0', 'white-space': 'pre-wrap', 'word-break': 'break-word', 'font-size': 'var(--font-small)' }}>{props.text}</pre>}
    >
      {(p) => (
        <div data-requests-body-json class="mono" style={{ 'font-size': 'var(--font-small)' }}>
          <JsonNode value={p().value} depth={0} />
        </div>
      )}
    </Show>
  );
};

const TimingBar: Component<{ result: RequestRunResult }> = (props) => {
  const bars = () => timingBars(props.result.outcome.timings);
  return (
    <Show when={bars().length > 0}>
      <div data-requests-timing style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)' }}>
        <div style={{ display: 'flex', gap: '2px', height: '5px', 'border-radius': '3px', overflow: 'hidden', background: 'var(--border-subtle)' }}>
          <For each={bars()}>{(b) => <div data-requests-phase={b.key} title={`${b.key} ${formatMs(b.ms)}`} style={{ width: `${(b.fraction * 100).toFixed(2)}%`, background: PHASE_COLOR[b.key], 'border-radius': '2px' }} />}</For>
        </div>
        <div style={{ display: 'flex', gap: '4px var(--space-3)', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'flex-wrap': 'wrap' }}>
          <For each={bars()}>
            {(b) => (
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
                <span style={{ width: '6px', height: '6px', 'border-radius': '50%', background: PHASE_COLOR[b.key] }} />
                {t(`requests.phase_${b.key}`)} <span style={{ color: 'var(--text-primary)', 'font-variant-numeric': 'tabular-nums' }}>{formatMs(b.ms)}</span>
              </span>
            )}
          </For>
          <Show when={props.result.outcome.timings}>
            <span data-requests-timing-total style={{ color: 'var(--text-muted)' }}>{t('requests.timing_total', { ms: formatMs(props.result.outcome.timings!.total_ms) })}</span>
          </Show>
        </div>
      </div>
    </Show>
  );
};

/** More than one run: the spread of the samples. A single run has nothing to summarise. */
const Stats: Component<{ result: RequestRunResult }> = (props) => {
  const stats = () => props.result.outcome.stats;
  const samples = () => props.result.outcome.samples.map((s) => s.ms);
  const buckets = () => histogramBuckets(samples(), 8);
  const tallest = () => Math.max(1, ...buckets().map((b) => b.count));
  return (
    <Show when={samples().length > 1 ? stats() : null}>
      {(s) => (
        <div data-requests-stats style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)' }}>
          <div style={{ display: 'flex', gap: '4px var(--space-3)', 'flex-wrap': 'wrap', 'font-size': 'var(--font-small)' }}>
            <span style={{ color: 'var(--text-muted)' }}>{t('requests.runs', { n: String(samples().length) })}</span>
            <For each={[['min', s().stats.min], ['median', s().stats.median], ['p95', s().stats.p95], ['max', s().stats.max]] as const}>
              {([k, v]) => (
                <span data-requests-stat={k}>
                  <span style={{ color: 'var(--text-muted)' }}>{t(`requests.stat_${k}`)} </span>
                  <span style={{ 'font-variant-numeric': 'tabular-nums' }}>{formatMs(v)}</span>
                </span>
              )}
            </For>
            <Show when={s().failed > 0}>
              <span data-requests-stat="failed" style={{ color: 'var(--danger)' }}>{t('requests.stat_failed')} {s().failed}</span>
            </Show>
          </div>
          <div style={{ display: 'flex', 'align-items': 'flex-end', gap: '3px', height: '28px' }} data-requests-histogram aria-hidden="true">
            <For each={buckets()}>
              {(b) => <div title={`${formatMs(b.from)} – ${formatMs(b.to)}: ${b.count}`} data-requests-bucket={b.count} style={{ flex: '1', 'max-width': '14px', height: `${Math.max(6, (b.count / tallest()) * 100)}%`, background: b.count ? PHASE_COLOR.ttfb : 'var(--border-subtle)', 'border-radius': '2px' }} />}
            </For>
          </div>
          <div data-requests-cold style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
            {t('requests.first_cold', { ms: formatMs(samples()[0]) })}
            <Show when={s().cold_extra_ms != null}> · {t('requests.cold_extra', { ms: formatMs(s().cold_extra_ms) })}</Show>
          </div>
        </div>
      )}
    </Show>
  );
};

export const RequestResponse: Component<{ getRect: () => RequestPanelRect }> = (props) => {
  const [now, setNow] = createSignal(Date.now());
  const [view, setView] = createSignal<'body' | 'headers' | 'timing'>('body');
  const [screenshot, setScreenshot] = createSignal(false);
  const [exportAnchor, setExportAnchor] = createSignal<HTMLElement | null>(null);
  const [copied, setCopied] = createSignal(false);

  createEffect(() => {
    if (!requestsRunning()) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 50);
    onCleanup(() => clearInterval(timer));
  });

  const elapsed = () => Math.max(0, now() - requestsRunStartedAt());
  const needsConfirm = () => isWriteMethod(requestsDraft().method) && !!currentEnvInfo()?.protected;

  const result = requestsResult;
  const response = () => result()?.outcome.response ?? null;
  const headlineMs = () => result()?.outcome.stats?.stats.median ?? result()?.outcome.timings?.total_ms ?? result()?.outcome.samples[0]?.ms ?? null;
  const family = () => statusFamily(response()?.status);
  const tone = () => STATUS_TONE[family()];
  const failures = () => (result()?.outcome.expects ?? []).filter((e) => !e.pass);
  const failReason = () => {
    const first = failures()[0];
    if (!first) return '';
    const why = first.check.startsWith('status ') ? t('requests.fail_expected', { want: first.check.slice(7), detail: first.detail }) : `${first.check}: ${first.detail}`;
    return failures().length > 1 ? `${why} (+${failures().length - 1})` : why;
  };
  const repeated = () => (result()?.outcome.samples.length ?? 0) > 1;
  const hasTiming = () => timingBars(result()?.outcome.timings).length > 0 || repeated();
  /** Tab buttons: text only, the selected one underlined; the accent stays on Send. */
  const tabStyle = (on: boolean) => ({
    background: 'transparent', border: 'none', 'border-bottom': `2px solid ${on ? 'var(--text-secondary)' : 'transparent'}`, 'border-radius': '0',
    color: on ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
    'font-weight': on ? '600' : '400', padding: '4px 2px', 'margin-bottom': '-1px', 'white-space': 'nowrap',
  }) as const;

  const copyMarkdown = async () => {
    const md = requestsEvidence()?.markdown;
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard refused: the file is on disk */
    }
  };

  const doExport = () => {
    const shot = screenshot();
    // Close the menu first so it is not in the screenshot.
    setExportAnchor(null);
    void exportEvidence(shot, shot ? props.getRect() : undefined);
  };

  return (
    <div data-requests-response style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-3)', 'margin-top': 'var(--space-2)' }}>
      <Show when={requestsRunning()}>
        <div data-requests-inflight role="status" style={{ display: 'flex', 'align-items': 'baseline', gap: 'var(--space-3)', padding: 'var(--space-2) 0' }}>
          <span data-requests-timer class="mono" style={{ 'font-size': requestsDemo() ? '44px' : '20px', 'font-weight': '600', 'font-variant-numeric': 'tabular-nums' }}>{Math.round(elapsed())} ms</span>
          <span style={{ color: 'var(--text-secondary)', 'font-size': 'var(--font-small)' }}>
            <Show when={needsConfirm()} fallback={elapsed() > 3000 ? t('requests.in_flight_slow') : t('requests.in_flight')}>
              <span data-requests-waiting-confirm>{t('requests.waiting_confirm')}</span>
            </Show>
          </span>
        </div>
      </Show>

      <Show when={requestsRunError()}>
        <div data-requests-run-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap' }}>{requestsRunError()}</div>
      </Show>

      <Show when={result()}>
        {(r) => (
          <>
            <div
              data-requests-band={family()}
              title={r().headline}
              style={{
                display: 'flex', 'align-items': 'center', 'flex-wrap': 'wrap', gap: 'var(--space-1) var(--space-3)', 'min-width': '0',
                'font-size': requestsDemo() ? '20px' : 'var(--font-small)',
              }}
            >
              <span
                data-requests-status
                style={{ background: tint(tone()), color: tone(), 'border-radius': '999px', padding: '2px 10px', 'font-weight': '600', 'white-space': 'nowrap' }}
              >
                {response() ? `${response()!.status}${statusReason(response()!.status) ? ` ${statusReason(response()!.status)}` : ''}` : t('requests.no_response')}
              </span>
              <span data-requests-ms style={{ color: 'var(--text-secondary)', 'font-variant-numeric': 'tabular-nums' }}>{formatMs(headlineMs())}</span>
              <Show when={response()}>
                <span data-requests-size style={{ color: 'var(--text-muted)' }}>{formatBytes(response()!.size)}</span>
              </Show>
              <span data-requests-target style={{ color: 'var(--text-muted)' }}>{r().outcome.target}</span>
              <Show when={r().scenario}>
                <span data-requests-run-scenario title={t('requests.scenario')} style={{ ...chipStyle, 'min-width': '0', 'max-width': '40%', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{r().scenario}</span>
              </Show>
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: 'var(--space-1)', 'margin-left': 'auto', 'min-width': '0' }}>
                <Show when={r().outcome.expects.length > 0}>
                  <span
                    data-requests-verdict={r().passed ? 'pass' : 'fail'}
                    style={{
                      background: tint(r().passed ? 'var(--success)' : 'var(--danger)'), color: r().passed ? 'var(--success)' : 'var(--danger)',
                      'border-radius': '999px', padding: '2px 10px', 'font-size': 'var(--font-caption)', 'font-weight': '600', 'min-width': '0', 'overflow-wrap': 'anywhere',
                    }}
                  >
                    {r().passed ? t('requests.pass') : t('requests.fail')}
                    <Show when={!r().passed && failReason()}>
                      <span data-requests-fail-reason style={{ 'font-weight': '400' }}> · {failReason()}</span>
                    </Show>
                  </span>
                </Show>
                <Show when={r().runId && !requestsDemo()}>
                  <IconButton
                    label={requestsExporting() ? t('requests.exporting') : t('requests.export')}
                    disabled={requestsExporting()}
                    onClick={(e) => setExportAnchor(exportAnchor() ? null : (e.currentTarget as HTMLElement))}
                    attrs={{ 'data-requests-export-menu': '', 'aria-haspopup': 'menu', 'aria-expanded': String(exportAnchor() !== null) }}
                  >
                    <DownloadIcon size={14} />
                  </IconButton>
                </Show>
              </span>
            </div>

            <Show when={exportAnchor()}>
              {(anchor) => (
                <AnchoredPopover anchor={anchor()} role="menu" label={t('requests.export_menu')} width={220} onClose={() => setExportAnchor(null)} attrs={{ 'data-requests-export-popover': '' }}>
                  <button
                    type="button"
                    role="menuitem"
                    data-requests-export
                    disabled={requestsExporting()}
                    onClick={doExport}
                    style={{ background: 'transparent', border: 'none', 'border-radius': 'var(--radius-md)', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', 'text-align': 'left', padding: '6px 8px' }}
                  >
                    {t('requests.export')}
                  </button>
                  <label style={{ display: 'flex', gap: '6px', 'align-items': 'center', padding: '6px 8px', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" data-requests-screenshot checked={screenshot()} onChange={(e) => setScreenshot(e.currentTarget.checked)} />
                    {t('requests.include_screenshot')}
                  </label>
                </AnchoredPopover>
              )}
            </Show>

            <Show when={r().outcome.error}>
              <div data-requests-outcome-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap' }}>{r().outcome.error}</div>
            </Show>
            <Show when={r().note}>
              <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{r().note}</div>
            </Show>
            <Show when={response()?.redirected}>
              <div data-requests-redirect style={{ color: 'var(--warning)', 'font-size': 'var(--font-small)' }}>{t('requests.redirected', { location: response()?.location ?? '' })}</div>
            </Show>

            <Show when={response()}>
              <div data-requests-payload style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)' }}>
                <Show when={!requestsDemo()}>
                  <div style={{ display: 'flex', gap: 'var(--space-3)', 'border-bottom': '1px solid var(--border-subtle)' }}>
                    <button type="button" data-requests-view="body" aria-pressed={view() === 'body'} onClick={() => setView('body')} style={tabStyle(view() === 'body')}>{t('requests.view_body')}</button>
                    <button type="button" data-requests-view="headers" aria-pressed={view() === 'headers'} onClick={() => setView('headers')} style={tabStyle(view() === 'headers')}>{t('requests.view_headers')} ({response()!.headers.length})</button>
                    <Show when={hasTiming()}>
                      <button type="button" data-requests-view="timing" aria-pressed={view() === 'timing'} onClick={() => setView('timing')} style={tabStyle(view() === 'timing')}>{t('requests.view_timing')}</button>
                    </Show>
                  </div>
                </Show>
                <Show when={view() === 'body' || requestsDemo()}>
                  <div style={{ 'max-height': requestsDemo() ? '320px' : '240px', overflow: 'auto', background: 'var(--surface-2)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)' }}>
                    <Show when={response()!.binary}><div style={{ color: 'var(--text-muted)' }}>{t('requests.binary', { size: formatBytes(response()!.size) })}</div></Show>
                    <Show when={!response()!.binary && response()!.body !== null && response()!.body !== ''} fallback={<Show when={!response()!.binary}><div style={{ color: 'var(--text-muted)' }}>{t('requests.empty_body')}</div></Show>}>
                      <Body text={response()!.body ?? ''} />
                    </Show>
                    <Show when={response()!.truncated}><div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.truncated')}</div></Show>
                  </div>
                </Show>
                <Show when={view() === 'headers' && !requestsDemo()}>
                  <table data-requests-headers class="mono" style={{ 'font-size': 'var(--font-caption)', 'border-collapse': 'collapse', width: '100%', 'table-layout': 'fixed' }}>
                    <tbody>
                      <For each={response()!.headers}>
                        {([k, v]) => (
                          <tr style={{ 'border-bottom': '1px solid var(--border-subtle)' }}>
                            <td style={{ padding: '3px 8px 3px 0', color: 'var(--text-secondary)', 'vertical-align': 'top', width: '34%', 'overflow-wrap': 'anywhere' }}>{k}</td>
                            <td style={{ padding: '3px 0', 'overflow-wrap': 'anywhere' }}>{v}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>
                <Show when={(view() === 'timing' && !requestsDemo()) || requestsDemo()}>
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-3)', padding: 'var(--space-1) 0' }}>
                    <TimingBar result={r()} />
                    <Stats result={r()} />
                  </div>
                </Show>
              </div>
            </Show>

            <Show when={r().outcome.expects.length > 0}>
              <details data-requests-assertions open={failures().length > 0} style={{ 'font-size': 'var(--font-small)' }}>
                <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.assertions')} ({r().outcome.expects.length})</summary>
                <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'padding-top': 'var(--space-1)' }}>
                  <For each={r().outcome.expects}>
                    {(e) => (
                      <div data-requests-assertion={e.pass ? 'pass' : 'fail'} style={{ display: 'flex', gap: '6px', 'min-width': '0' }}>
                        <span aria-label={e.pass ? t('requests.pass') : t('requests.fail')} style={{ color: e.pass ? 'var(--success)' : 'var(--danger)' }}>{e.pass ? '✓' : '✗'}</span>
                        <span class="mono" style={{ 'overflow-wrap': 'anywhere' }}>{e.check}</span>
                        <Show when={e.detail}><span style={{ color: 'var(--text-muted)', 'overflow-wrap': 'anywhere' }}>{e.detail}</span></Show>
                      </div>
                    )}
                  </For>
                </div>
              </details>
            </Show>

            <Show when={requestsEvidenceError() || requestsEvidence()}>
              <div data-requests-evidence style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                <Show when={requestsEvidenceError()}>
                  <div data-requests-evidence-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap' }}>{requestsEvidenceError()}</div>
                </Show>
                <Show when={requestsEvidence()}>
                  {(ev) => (
                    <div data-requests-evidence-done style={{ 'font-size': 'var(--font-small)', display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
                      <div style={{ color: 'var(--success)' }}>{t('requests.exported', { dir: ev().dir })}</div>
                      <For each={[ev().markdownPath, ev().jsonPath, ev().panelPath].filter((p): p is string => !!p)}>
                        {(p) => <div data-requests-evidence-file class="mono" title={p} style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'word-break': 'break-all' }}>{lastSegment(p)} · {p}</div>}
                      </For>
                      <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{ev().summary}</div>
                      <div>
                        <button type="button" data-requests-copy-markdown onClick={() => void copyMarkdown()} style={buttonStyle}>{copied() ? t('requests.copied') : t('requests.copy_markdown')}</button>
                      </div>
                    </div>
                  )}
                </Show>
              </div>
            </Show>
          </>
        )}
      </Show>
    </div>
  );
};

export default RequestResponse;
