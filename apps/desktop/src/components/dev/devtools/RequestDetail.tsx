/**
 * One request, beside the network table: Headers / Response / Timing /
 * Initiator, plus "Copy as cURL" and "Ask AI".
 */

import { type Component, Match, Show, Switch, createEffect, createMemo, createSignal } from 'solid-js';

import { t } from '../../../i18n';
import { devmcpEnabled } from '../../../store/devmcp';
import { saveNetRequest } from '../../../store/requests';
import type { NavMark, NetRequest } from '../../../lib/commands';
import {
  actionText,
  formatClockMs,
  formatDuration,
  formatSinceNav,
  headerPairs,
  requestPath,
  statusLabel,
  statusTone,
  timingPhases,
  timingRestricted,
  timingSegments,
  toneColor,
} from '../../../lib/devtools';
import { prettyBody } from '../../../lib/error-inbox';
import { ASK_BTN, BarList, HeaderTable, MONO_BOX, MUTED_NOTE, SECTION_LABEL, SMALL_BTN, TabStrip, TimingStack } from './shared';

type DetailTab = 'headers' | 'response' | 'timing' | 'origin';

export const RequestDetail: Component<{
  tabId: string;
  request: NetRequest;
  nav: NavMark | null;
  navStart: number;
  /** Switch to this tab when it changes (an agent's `devtools_show`). */
  focusTab?: { tab: DetailTab; seq: number } | null;
  onClose: () => void;
  onCopyCurl: (r: NetRequest) => void;
  onAsk: (r: NetRequest) => void;
}> = (props) => {
  const [tab, setTab] = createSignal<DetailTab>('headers');
  const [saveError, setSaveError] = createSignal<string | null>(null);
  // Once per ask: live updates re-render the row but must not undo the user's pick.
  let appliedSeq = -1;
  createEffect(() => {
    const f = props.focusTab;
    if (!f || f.seq === appliedSeq) return;
    appliedSeq = f.seq;
    setTab(f.tab);
  });
  const r = () => props.request;
  const idBase = () => `devtools-${props.tabId}-detail`;
  const body = createMemo(() => (r().responseBodyPreview ? prettyBody(r().responseBodyPreview!) : null));
  const reqBody = createMemo(() => (r().requestBodyPreview ? prettyBody(r().requestBodyPreview!) : null));
  const phases = createMemo(() => timingPhases(r()).map((p) => ({ label: t(`devtools.timing.${p.key}`), ms: p.ms })));
  const serverTiming = createMemo(() =>
    (r().serverTiming ?? [])
      .filter((e) => typeof e.dur === 'number' && e.dur >= 0)
      .map((e) => ({ label: e.name, ms: e.dur as number, title: e.desc ?? e.name })),
  );
  /** fetch/xhr: `url:line:col` of the calling frame; resources: their `initiatorType`. */
  const initiator = () => r().initiator || null;

  return (
    <section
      data-devtools-detail={r().id}
      aria-label={t('devtools.detail.label')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      }}
      style={{ display: 'flex', 'flex-direction': 'column', 'min-width': '0', 'min-height': '0', height: '100%', 'border-left': '1px solid var(--border-subtle)' }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', padding: '4px 6px 0 8px', 'flex-shrink': '0' }}>
        <span class="mono" style={{ 'font-size': '11px', 'font-weight': '700', color: 'var(--text-primary)', 'flex-shrink': '0' }}>{r().method.toUpperCase()}</span>
        <span class="mono" title={r().url} style={{ 'font-size': '11px', color: 'var(--text-secondary)', flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
          {requestPath(r().url)}
        </span>
        <span class="mono" data-devtools-detail-status style={{ 'font-size': '11px', 'font-weight': '700', color: toneColor(statusTone(r())), 'flex-shrink': '0' }}>{statusLabel(r())}</span>
        <button type="button" data-devtools-detail-close aria-label={t('devtools.detail.close')} title={t('devtools.detail.close')} onClick={() => props.onClose()} style={{ ...SMALL_BTN, border: 'none', padding: '2px 5px' }}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', padding: '4px 8px 0', 'flex-wrap': 'wrap', 'flex-shrink': '0' }}>
        <button type="button" data-devtools-curl style={SMALL_BTN} onClick={() => props.onCopyCurl(r())}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 17l6-5-6-5M12 19h8" />
          </svg>
          {t('devtools.curl')}
        </button>
        <Show when={devmcpEnabled()}>
          <button
            type="button"
            data-devtools-save-request
            style={SMALL_BTN}
            onClick={() => {
              setSaveError(null);
              saveNetRequest({
                method: r().method,
                url: r().url,
                requestHeaders: r().requestHeaders,
                requestBodyPreview: r().requestBodyPreview,
              }).catch((e: unknown) => setSaveError(t('devtools.save_request_failed', { error: e instanceof Error ? e.message : String(e) })));
            }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" />
            </svg>
            {t('devtools.save_request')}
          </button>
        </Show>
        <button type="button" data-devtools-ask-request style={ASK_BTN} onClick={() => props.onAsk(r())}>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
          </svg>
          {t('devtools.ask')}
        </button>
      </div>
      <Show when={saveError()}>
        <div role="alert" data-devtools-save-request-error style={{ ...MUTED_NOTE, color: 'var(--red)', padding: '2px 8px' }}>{saveError()}</div>
      </Show>
      <div style={{ padding: '2px 4px 0', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
        <TabStrip<DetailTab>
          idBase={idBase()}
          label={t('devtools.detail.label')}
          dense
          active={tab()}
          onSelect={setTab}
          tabs={[
            { key: 'headers', label: t('devtools.detail.headers') },
            { key: 'response', label: t('devtools.detail.response') },
            { key: 'timing', label: t('devtools.detail.timing') },
            { key: 'origin', label: t('devtools.detail.origin') },
          ]}
        />
      </div>
      <div
        role="tabpanel"
        id={`${idBase()}-panel-${tab()}`}
        aria-labelledby={`${idBase()}-tab-${tab()}`}
        tabindex="0"
        data-devtools-detail-panel={tab()}
        style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', padding: '8px', display: 'flex', 'flex-direction': 'column', gap: '10px' }}
      >
        <Switch>
          <Match when={tab() === 'headers'}>
            <HeaderTable
              which="general"
              title={t('devtools.detail.general')}
              headers={[
                [t('devtools.detail.url'), r().url],
                [t('devtools.detail.method'), r().method.toUpperCase()],
                [t('devtools.detail.status'), `${statusLabel(r())}${r().statusText ? ` ${r().statusText}` : ''}`],
                ...(r().failed ? [[t('devtools.detail.failure'), r().failed!] as [string, string]] : []),
              ]}
            />
            <HeaderTable which="request" title={t('devtools.detail.request_headers')} headers={headerPairs(r().requestHeaders)} />
            <HeaderTable which="response" title={t('devtools.detail.response_headers')} headers={headerPairs(r().responseHeaders)} />
            <Show when={reqBody()}>
              {(b) => (
                <div>
                  <div style={SECTION_LABEL}>{t('devtools.detail.request_body')}{b().json ? ' · JSON' : ''}</div>
                  <pre data-devtools-request-body class="mono" style={{ ...MONO_BOX, 'max-height': '160px', overflow: 'auto' }}>{b().text}</pre>
                </div>
              )}
            </Show>
          </Match>
          <Match when={tab() === 'response'}>
            <Show when={body()} fallback={<div style={MUTED_NOTE}>{t('devtools.detail.no_body')}</div>}>
              {(b) => (
                <pre data-devtools-response-body class="mono" style={{ ...MONO_BOX, flex: '1', overflow: 'auto' }}>{b().text}</pre>
              )}
            </Show>
          </Match>
          <Match when={tab() === 'timing'}>
            <div style={{ display: 'flex', gap: '16px', 'font-size': '10.5px', color: 'var(--text-muted)', 'flex-wrap': 'wrap' }}>
              <span title={formatClockMs(r().startTs)}>
                {t('devtools.detail.started')}{' '}
                <strong class="mono" style={{ color: 'var(--text-primary)' }}>{formatSinceNav(r().startTs, props.navStart)}</strong>
              </span>
              <Show when={r().durationMs != null}>
                <span>
                  {t('devtools.detail.duration')}{' '}
                  <strong data-devtools-detail-duration class="mono" style={{ color: 'var(--text-primary)' }}>{formatDuration(r().durationMs!)}</strong>
                </span>
              </Show>
            </div>
            <Show when={phases().length > 0}>
              <div>
                <div style={SECTION_LABEL}>{t('devtools.detail.phases')}</div>
                <TimingStack segments={timingSegments(r().timing)} attr="data-devtools-timing-stack" legend />
                <BarList attr="data-devtools-phases" items={phases()} color="var(--horizon)" />
              </div>
            </Show>
            <Show when={timingRestricted(r())}>
              <div data-devtools-timing-restricted role="note" style={{ ...MUTED_NOTE, 'line-height': '1.45' }}>
                {t('devtools.timing.restricted')}
              </div>
            </Show>
            <Show when={serverTiming().length > 0}>
              <div>
                <div style={SECTION_LABEL}>Server-Timing</div>
                <BarList attr="data-devtools-server-timing" items={serverTiming()} color="var(--amber)" />
              </div>
            </Show>
            <Show when={phases().length === 0 && serverTiming().length === 0 && !timingRestricted(r())}>
              <div style={MUTED_NOTE}>{t('devtools.detail.no_timing')}</div>
            </Show>
          </Match>
          <Match when={tab() === 'origin'}>
            <Show when={r().action}>
              {(a) => (
                <div data-devtools-origin-action>
                  <div style={SECTION_LABEL}>{t('devtools.detail.action')}</div>
                  <div style={{ 'font-size': '11px', color: 'var(--text-primary)' }}>
                    {actionText(a())}
                    {a().role ? <span style={{ color: 'var(--text-muted)' }}> ({a().role})</span> : null}
                    <span class="mono" title={formatClockMs(a().ts)} style={{ color: 'var(--text-muted)', 'margin-left': '6px' }}>
                      {formatSinceNav(a().ts, props.navStart)}
                    </span>
                  </div>
                </div>
              )}
            </Show>
            <Show when={initiator()}>
              {(i) => (
                <div data-devtools-origin-initiator>
                  <div style={SECTION_LABEL}>{t('devtools.detail.initiator')}</div>
                  <div class="mono" style={{ 'font-size': '10.5px', color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere' }}>{i()}</div>
                </div>
              )}
            </Show>
            <Show when={!r().action && !initiator()}>
              <div style={MUTED_NOTE}>{t('devtools.detail.no_origin')}</div>
            </Show>
          </Match>
        </Switch>
      </div>
    </section>
  );
};
