/**
 * The response side of the Requests panel (#173): the in-flight timer, the status band, timings,
 * repeat statistics, assertions, the body and headers, and the evidence export.
 *
 * Everything the server said (body, headers, location) is untrusted: it is rendered as text
 * nodes only, never as markup.
 */

import { type Component, For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';

import { t } from '../../i18n';
import type { RequestPanelRect, RequestRunResult } from '../../lib/commands';
import {
  STATUS_COLOR,
  formatBytes,
  formatMs,
  histogramBuckets,
  isWriteMethod,
  lastSegment,
  prettyJson,
  statusFamily,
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
import { buttonStyle, chipStyle, sectionLabelStyle } from './requests-ui';

const PHASE_COLOR = { dns: 'var(--info)', ttfb: 'var(--accent)', download: 'var(--green)' } as const;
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
      <div data-requests-timing>
        <div style={{ display: 'flex', height: '10px', 'border-radius': '5px', overflow: 'hidden', background: 'var(--surface-2)' }}>
          <For each={bars()}>{(b) => <div data-requests-phase={b.key} title={`${b.key} ${formatMs(b.ms)}`} style={{ width: `${(b.fraction * 100).toFixed(2)}%`, background: PHASE_COLOR[b.key] }} />}</For>
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-3)', 'margin-top': '4px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'flex-wrap': 'wrap' }}>
          <For each={bars()}>
            {(b) => (
              <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
                <span style={{ width: '8px', height: '8px', 'border-radius': '2px', background: PHASE_COLOR[b.key] }} />
                {t(`requests.phase_${b.key}`)} {formatMs(b.ms)}
              </span>
            )}
          </For>
        </div>
      </div>
    </Show>
  );
};

const Stats: Component<{ result: RequestRunResult }> = (props) => {
  const stats = () => props.result.outcome.stats;
  const samples = () => props.result.outcome.samples.map((s) => s.ms);
  const buckets = () => histogramBuckets(samples(), 8);
  const tallest = () => Math.max(1, ...buckets().map((b) => b.count));
  return (
    <Show when={stats()}>
      {(s) => (
        <div data-requests-stats style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
          <div style={{ display: 'flex', gap: 'var(--space-3)', 'flex-wrap': 'wrap', 'font-size': 'var(--font-small)' }}>
            <For each={[['min', s().stats.min], ['median', s().stats.median], ['p95', s().stats.p95], ['max', s().stats.max]] as const}>
              {([k, v]) => (
                <span data-requests-stat={k}>
                  <span style={{ color: 'var(--text-muted)' }}>{t(`requests.stat_${k}`)} </span>
                  <strong>{formatMs(v)}</strong>
                </span>
              )}
            </For>
            <span data-requests-stat="failed"><span style={{ color: 'var(--text-muted)' }}>{t('requests.stat_failed')} </span><strong>{s().failed}</strong></span>
          </div>
          <div style={{ display: 'flex', 'align-items': 'flex-end', gap: '2px', height: '34px' }} data-requests-histogram aria-hidden="true">
            <For each={buckets()}>
              {(b) => <div title={`${formatMs(b.from)} – ${formatMs(b.to)}: ${b.count}`} data-requests-bucket={b.count} style={{ flex: '1', height: `${Math.max(6, (b.count / tallest()) * 100)}%`, background: b.count ? 'var(--accent)' : 'var(--surface-2)', 'border-radius': '2px' }} />}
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
  const [view, setView] = createSignal<'body' | 'headers'>('body');
  const [screenshot, setScreenshot] = createSignal(false);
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
  const color = () => STATUS_COLOR[family()];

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

  return (
    <div data-requests-response style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)' }}>
      <Show when={requestsRunning()}>
        <div data-requests-inflight role="status" style={{ display: 'flex', 'align-items': 'baseline', gap: 'var(--space-3)', padding: 'var(--space-3)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)' }}>
          <span data-requests-timer class="mono" style={{ 'font-size': requestsDemo() ? '44px' : '28px', 'font-weight': '700', 'font-variant-numeric': 'tabular-nums' }}>{Math.round(elapsed())} ms</span>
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
              style={{
                display: 'flex', 'align-items': 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', 'border-radius': 'var(--radius-md)',
                border: `1px solid ${color()}`, 'border-left': `6px solid ${color()}`, background: 'var(--surface-2)',
              }}
            >
              <span data-requests-status style={{ 'font-size': requestsDemo() ? '56px' : '32px', 'font-weight': '700', color: color(), 'line-height': '1' }}>
                {response() ? response()!.status : t('requests.no_response')}
              </span>
              <span data-requests-ms style={{ 'font-size': requestsDemo() ? '56px' : '32px', 'font-weight': '700', 'font-variant-numeric': 'tabular-nums', 'line-height': '1' }}>{formatMs(headlineMs())}</span>
              <Show when={response()}>
                <span data-requests-size style={{ color: 'var(--text-secondary)', 'font-size': 'var(--font-small)' }}>{formatBytes(response()!.size)}</span>
              </Show>
              <span style={{ flex: '1' }} />
              <Show when={r().scenario}>
                <span data-requests-run-scenario title={t('requests.scenario')} style={{ ...chipStyle, 'min-width': '0', 'max-width': '40%', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{r().scenario}</span>
              </Show>
              <span data-requests-verdict={r().passed ? 'pass' : 'fail'} style={{ ...chipStyle, color: r().passed ? 'var(--green)' : 'var(--red)', 'border-color': r().passed ? 'var(--green)' : 'var(--red)', 'font-weight': '700' }}>
                {r().passed ? t('requests.pass') : t('requests.fail')}
              </span>
            </div>

            <div data-requests-headline class="mono" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'word-break': 'break-word' }}>{r().headline}</div>
            <Show when={r().outcome.error}>
              <div data-requests-outcome-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap' }}>{r().outcome.error}</div>
            </Show>
            <Show when={r().note}>
              <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{r().note}</div>
            </Show>
            <Show when={response()?.redirected}>
              <div data-requests-redirect style={{ color: 'var(--amber)', 'font-size': 'var(--font-small)' }}>{t('requests.redirected', { location: response()?.location ?? '' })}</div>
            </Show>

            <TimingBar result={r()} />
            <Stats result={r()} />

            <Show when={r().outcome.expects.length > 0}>
              <div data-requests-assertions style={{ display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
                <div style={sectionLabelStyle}>{t('requests.assertions')}</div>
                <For each={r().outcome.expects}>
                  {(e) => (
                    <div data-requests-assertion={e.pass ? 'pass' : 'fail'} style={{ display: 'flex', gap: '6px', 'font-size': 'var(--font-small)' }}>
                      <span aria-label={e.pass ? t('requests.pass') : t('requests.fail')} style={{ color: e.pass ? 'var(--green)' : 'var(--red)', 'font-weight': '700' }}>{e.pass ? '✓' : '✗'}</span>
                      <span class="mono">{e.check}</span>
                      <Show when={e.detail}><span style={{ color: 'var(--text-muted)' }}>{e.detail}</span></Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <Show when={response()}>
              <div data-requests-payload>
                <div style={{ display: 'flex', gap: '4px', 'margin-bottom': '4px' }}>
                  <button type="button" data-requests-view="body" aria-pressed={view() === 'body'} onClick={() => setView('body')} style={{ ...buttonStyle, 'font-weight': view() === 'body' ? '700' : '400' }}>{t('requests.view_body')}</button>
                  <Show when={!requestsDemo()}>
                    <button type="button" data-requests-view="headers" aria-pressed={view() === 'headers'} onClick={() => setView('headers')} style={{ ...buttonStyle, 'font-weight': view() === 'headers' ? '700' : '400' }}>{t('requests.view_headers')} ({response()!.headers.length})</button>
                  </Show>
                </div>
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
                  <table data-requests-headers class="mono" style={{ 'font-size': 'var(--font-caption)', 'border-collapse': 'collapse', width: '100%' }}>
                    <tbody>
                      <For each={response()!.headers}>
                        {([k, v]) => (
                          <tr style={{ 'border-bottom': '1px solid var(--border-subtle)' }}>
                            <td style={{ padding: '2px 8px 2px 0', color: 'var(--text-secondary)', 'vertical-align': 'top', 'white-space': 'nowrap' }}>{k}</td>
                            <td style={{ padding: '2px 0', 'word-break': 'break-all' }}>{v}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>
              </div>
            </Show>

            <Show when={r().runId && !requestsDemo()}>
              <div data-requests-evidence style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'border-top': '1px solid var(--border-subtle)', 'padding-top': 'var(--space-2)' }}>
                <div style={{ display: 'flex', gap: '8px', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                  <button type="button" data-requests-export disabled={requestsExporting()} onClick={() => void exportEvidence(screenshot(), screenshot() ? props.getRect() : undefined)} style={buttonStyle}>
                    {requestsExporting() ? t('requests.exporting') : t('requests.export')}
                  </button>
                  <label style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" data-requests-screenshot checked={screenshot()} onChange={(e) => setScreenshot(e.currentTarget.checked)} />
                    {t('requests.include_screenshot')}
                  </label>
                </div>
                <Show when={requestsEvidenceError()}>
                  <div data-requests-evidence-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap' }}>{requestsEvidenceError()}</div>
                </Show>
                <Show when={requestsEvidence()}>
                  {(ev) => (
                    <div data-requests-evidence-done style={{ 'font-size': 'var(--font-small)', display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
                      <div style={{ color: 'var(--green)' }}>{t('requests.exported', { dir: ev().dir })}</div>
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
