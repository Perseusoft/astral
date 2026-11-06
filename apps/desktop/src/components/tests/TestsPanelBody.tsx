/**
 * The Tests panel (issue #32): saved tests grouped by ticket/project, and the
 * selected test's detail with ▶ Play, live step progress, run controls, the
 * finished run's evidence and the run history.
 *
 * Two screens in one narrow panel — the list, and a test — so it can sit next
 * to the browser panel the run drives. Rust creates that panel (`tabId`) and
 * `store/saved-tests.ts` brings it to the front; this one only watches.
 *
 * No popovers: the pickers are native `<select>`s and the slider a native
 * range input, so nothing here ever needs the native-webview occlusion dance.
 */

import { type Component, For, Match, Show, Switch, createMemo, onMount } from 'solid-js';

import { t } from '../../i18n';
import { openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import type { SavedTest, TestRecordMode, TestRunBrief } from '../../lib/commands';
import { formatDateTime } from '../../lib/format-locale';
import {
  RECORD_MODES,
  SLOW_MO_MAX_MS,
  SLOW_MO_MIN_MS,
  SLOW_MO_STEP_MS,
  folderName,
  groupTests,
  hoursLeft,
  isRunActive,
  lastRunGlyph,
  parseTicketRef,
  runProgress,
  toMs,
  type RunView,
  type StepView,
} from '../../lib/saved-tests';
import {
  openRunReport,
  openTicketUrl,
  pauseRun,
  playSelected,
  refreshTests,
  resumeRun,
  savedTests,
  selectTest,
  setRunOptions,
  stepRun,
  stopRun,
} from '../../store/saved-tests';

const BTN = {
  display: 'inline-flex',
  'align-items': 'center',
  gap: '6px',
  padding: '4px 10px',
  'min-height': '26px',
  'box-sizing': 'border-box',
  'border-radius': '7px',
  border: '1px solid var(--border-default)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-semibold)',
  'font-family': 'inherit',
} as const;

const LINK_BTN = {
  ...BTN,
  border: 'none',
  padding: '0',
  'min-height': '0',
  color: 'var(--accent-text)',
  'text-decoration': 'underline',
  'text-underline-offset': '2px',
} as const;

const LABEL = {
  'font-size': '10px',
  'font-weight': '700',
  'letter-spacing': '0.06em',
  'text-transform': 'uppercase',
  color: 'var(--text-muted)',
} as const;

/** Read by screen readers, not drawn. */
const SR_ONLY = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: '0',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  'white-space': 'nowrap',
  border: '0',
} as const;

const HINT = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' } as const;

const FIELD = {
  padding: '5px 8px',
  'border-radius': '7px',
  border: '1px solid var(--border-default)',
  background: 'var(--surface-2)',
  color: 'var(--text-primary)',
  'font-size': 'var(--font-small)',
  'font-family': 'inherit',
} as const;

function statusLabel(status: string | undefined): string {
  return status ? t(`tests.status.${status}`) : t('tests.status.never');
}

const StatusGlyph: Component<{ status: string | undefined }> = (props) => (
  <Show when={lastRunGlyph(props.status as never)}>
    {(g) => (
      <span role="img" aria-label={statusLabel(props.status)} title={statusLabel(props.status)} data-tests-glyph={props.status}>
        {g()}
      </span>
    )}
  </Show>
);

const TemporaryBadge: Component<{ test: SavedTest }> = (props) => {
  const left = () => hoursLeft(props.test.expiresAt, Date.now());
  return (
    <span
      data-tests-temporary
      style={{
        'font-size': '9.5px',
        'font-weight': '700',
        padding: '1px 6px',
        'border-radius': '999px',
        border: '1px solid var(--amber)',
        color: 'var(--amber)',
        'white-space': 'nowrap',
      }}
    >
      {left() == null ? t('tests.temporary') : t('tests.temporary_expires', { n: String(left()) })}
    </span>
  );
};

/* ── List ─────────────────────────────────────────────────────────────────── */

const TestList: Component = () => {
  const groups = createMemo(() => groupTests(savedTests.list()));
  return (
    <div data-tests-list style={{ display: 'flex', 'flex-direction': 'column', 'min-height': '0', flex: '1' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '8px 12px', 'border-bottom': '1px solid var(--border-subtle)' }}>
        <span style={{ ...HINT, flex: '1' }}>{t('tests.count', { n: String(savedTests.list().length) })}</span>
        <button type="button" data-tests-refresh style={BTN} onClick={() => void refreshTests()}>
          {t('tests.refresh')}
        </button>
      </div>
      <div style={{ flex: '1', overflow: 'auto', padding: '6px 0' }}>
        <Switch>
          <Match when={savedTests.listError()}>
            {(err) => (
              <div role="alert" data-tests-list-error style={{ padding: '12px', 'font-size': 'var(--font-small)', color: 'var(--red)' }}>
                {t('tests.error.list', { error: err() })}
              </div>
            )}
          </Match>
          <Match when={!savedTests.loaded()}>
            <div style={{ ...HINT, padding: '12px' }}>{t('common.loading')}</div>
          </Match>
          <Match when={savedTests.list().length === 0}>
            <div data-tests-empty style={{ padding: '18px 14px', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)', 'font-weight': 'var(--font-weight-semibold)' }}>
                {t('tests.empty_title')}
              </div>
              <div style={HINT}>{t('tests.empty_hint')}</div>
            </div>
          </Match>
          <Match when={true}>
            <For each={groups()}>
              {(group) => {
                const headingId = `tests-group-${group.key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
                return (
                  <section aria-labelledby={headingId} data-tests-group={group.key} style={{ 'margin-bottom': '6px' }}>
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '6px 12px 2px' }}>
                      <h3 id={headingId} style={{ ...LABEL, margin: '0', flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                        {group.kind === 'ticket'
                          ? t('tests.group.ticket', { ticket: group.label })
                          : group.kind === 'project'
                            ? t('tests.group.project', { project: group.label })
                            : t('tests.group.other')}
                      </h3>
                      <Show when={group.ticket?.url}>
                        {(url) => (
                          <button
                            type="button"
                            data-tests-group-ticket={group.label}
                            style={{ ...LINK_BTN, 'font-size': '10.5px' }}
                            aria-label={t('tests.open_ticket_named', { ticket: group.label })}
                            onClick={() => void openTicketUrl(url())}
                          >
                            {t('tests.open_ticket')}
                          </button>
                        )}
                      </Show>
                    </div>
                    <ul style={{ 'list-style': 'none', margin: '0', padding: '0' }}>
                      <For each={group.tests}>
                        {(test) => (
                          <li>
                            <button
                              type="button"
                              data-tests-row={test.id}
                              onClick={() => void selectTest(test.id)}
                              style={{
                                width: '100%',
                                display: 'flex',
                                'align-items': 'center',
                                gap: '8px',
                                padding: '6px 12px 6px 18px',
                                background: 'none',
                                border: 'none',
                                cursor: 'pointer',
                                'text-align': 'left',
                                'font-family': 'inherit',
                                color: 'var(--text-primary)',
                              }}
                            >
                              <span style={{ width: '16px', 'flex-shrink': '0', 'text-align': 'center', 'font-size': '11px' }}>
                                <Show
                                  when={savedTests.activeRun(test.id)}
                                  fallback={<StatusGlyph status={test.lastRun?.status} />}
                                >
                                  <StatusGlyph status="running" />
                                </Show>
                              </span>
                              <span style={{ flex: '1', 'min-width': '0' }}>
                                <span style={{ display: 'block', 'font-size': 'var(--font-small)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                                  {test.name}
                                </span>
                                <span style={{ display: 'block', 'font-size': '10px', color: 'var(--text-ghost)' }}>
                                  {t(test.author === 'agent' ? 'tests.author.agent' : 'tests.author.human')}
                                  <Show when={toMs(test.lastRun?.at)}>
                                    {(at) => <> · {t('tests.last_run_at', { time: formatDateTime(at(), { dateStyle: 'short', timeStyle: 'short' }) })}</>}
                                  </Show>
                                </span>
                              </span>
                              <Show when={test.temporary}>
                                <TemporaryBadge test={test} />
                              </Show>
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </section>
                );
              }}
            </For>
          </Match>
        </Switch>
      </div>
    </div>
  );
};

/* ── Run view ─────────────────────────────────────────────────────────────── */

const STEP_ICON: Record<StepView['status'], string> = {
  pending: '○',
  running: '▶',
  paused: '⏸',
  passed: '✓',
  failed: '✕',
};

const STEP_COLOR: Record<StepView['status'], string> = {
  pending: 'var(--text-ghost)',
  running: 'var(--accent-text)',
  paused: 'var(--amber)',
  passed: 'var(--green)',
  failed: 'var(--red)',
};

const StepList: Component<{ steps: StepView[]; current: number | null; active: boolean }> = (props) => (
  <ol data-tests-steps aria-label={t('tests.steps')} style={{ 'list-style': 'none', margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
    <For each={props.steps}>
      {(step, i) => {
        const isCurrent = () => props.active && props.current === i();
        return (
          <li
            data-tests-step={i()}
            data-status={step.status}
            aria-current={isCurrent() ? 'step' : undefined}
            style={{
              display: 'flex',
              gap: '8px',
              'align-items': 'flex-start',
              padding: '4px 8px',
              'border-radius': '6px',
              background: isCurrent() ? 'var(--accent-bg)' : 'transparent',
              border: `1px solid ${isCurrent() ? 'var(--accent)' : 'transparent'}`,
              transition: 'background 150ms, border-color 150ms',
            }}
          >
            <span aria-hidden="true" style={{ width: '14px', 'flex-shrink': '0', 'text-align': 'center', color: STEP_COLOR[step.status], 'font-weight': '700' }}>
              {STEP_ICON[step.status]}
            </span>
            <span style={{ flex: '1', 'min-width': '0' }}>
              <span style={{ display: 'block', 'font-size': 'var(--font-small)', color: step.status === 'pending' ? 'var(--text-muted)' : 'var(--text-primary)' }}>
                {step.name || t('tests.step_n', { n: String(i() + 1) })}
              </span>
              <span data-tests-step-status style={SR_ONLY}>
                {t(`tests.step_status.${step.status}`)}
              </span>
              <Show when={step.error}>
                <span data-tests-step-error style={{ display: 'block', 'font-size': '10.5px', color: 'var(--red)', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>
                  {step.error}
                </span>
              </Show>
            </span>
          </li>
        );
      }}
    </For>
  </ol>
);

const RunPanel: Component<{ run: RunView }> = (props) => {
  const run = () => props.run;
  /** The run folder id when an event named it (survives the replay's end); the replay id otherwise. */
  const reportRef = () => run().reportId || run().runId;
  const active = () => isRunActive(run());
  const progress = () => runProgress(run());
  const phaseText = () => {
    const p = progress();
    return t(`tests.phase.${run().phase}`, { done: String(p.done), total: String(p.total) });
  };
  return (
    <section data-tests-run={run().runId} data-phase={run().phase} aria-labelledby="tests-run-title" style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <h3 id="tests-run-title" style={{ ...LABEL, margin: '0' }}>{t('tests.run_title')}</h3>
        <span role="status" aria-live="polite" data-tests-phase style={{ 'font-size': 'var(--font-caption)', color: run().phase === 'failed' ? 'var(--red)' : run().phase === 'passed' ? 'var(--green)' : 'var(--text-secondary)' }}>
          {phaseText()}
        </span>
        <Show when={run().startedBy}>
          {(client) => (
            <span data-tests-started-by title={t('tests.started_by_tip')} style={{ 'font-size': 'var(--font-caption)', color: 'var(--accent-text)', 'margin-left': 'auto' }}>
              {t('tests.started_by', { client: client() })}
            </span>
          )}
        </Show>
      </div>

      <Show when={active()}>
        <div role="group" aria-label={t('tests.controls')} style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
          <Show
            when={run().phase === 'paused'}
            fallback={
              <button
                type="button"
                data-tests-pause
                disabled={run().pauseRequested}
                aria-busy={run().pauseRequested}
                title={run().pauseRequested ? t('tests.pausing_hint') : undefined}
                style={{ ...BTN, opacity: run().pauseRequested ? '0.6' : '1', cursor: run().pauseRequested ? 'progress' : 'pointer' }}
                onClick={() => void pauseRun(run().runId)}
              >
                <span aria-hidden="true">⏸</span> {run().pauseRequested ? t('tests.pausing') : t('tests.pause')}
              </button>
            }
          >
            <button type="button" data-tests-resume style={BTN} onClick={() => void resumeRun(run().runId)}>
              <span aria-hidden="true">▶</span> {t('tests.resume')}
            </button>
          </Show>
          <button
            type="button"
            data-tests-next
            style={{ ...BTN, opacity: run().phase === 'paused' ? '1' : '0.5', cursor: run().phase === 'paused' ? 'pointer' : 'not-allowed' }}
            disabled={run().phase !== 'paused'}
            onClick={() => void stepRun(run().runId)}
          >
            <span aria-hidden="true">⏭</span> {t('tests.next_step')}
          </button>
          <button type="button" data-tests-stop style={{ ...BTN, color: 'var(--red)', 'border-color': 'var(--red)' }} onClick={() => void stopRun(run().runId)}>
            <span aria-hidden="true">⏹</span> {t('tests.stop')}
          </button>
        </div>
      </Show>

      <Show when={active() && run().action}>
        {(action) => (
          <div data-tests-action aria-live="polite" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', padding: '6px 8px', background: 'var(--surface-2)', 'border-radius': '6px', 'font-family': 'var(--font-mono, ui-monospace, monospace)', 'overflow-wrap': 'anywhere' }}>
            {action().label}
          </div>
        )}
      </Show>

      <Show when={run().steps.length > 0} fallback={<div style={HINT}>{t('tests.no_steps')}</div>}>
        <StepList steps={run().steps} current={run().current} active={active()} />
      </Show>

      <Show when={!active() && run().error}>
        <div role="alert" data-tests-run-error style={{ 'font-size': 'var(--font-caption)', color: 'var(--red)', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{run().error}</div>
      </Show>

      <Show when={run().finished}>
        {(fin) => (
          <div data-tests-finished style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
            <Show when={fin().summary}>
              <div data-tests-summary style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere', padding: '8px', background: 'var(--surface-2)', 'border-radius': '6px', 'max-height': '140px', overflow: 'auto' }}>
                {fin().summary}
              </div>
            </Show>
            <Show when={fin().reportHtml} fallback={<div data-tests-no-report style={HINT}>{t('tests.no_report')}</div>}>
              <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                <button type="button" data-tests-report style={{ ...BTN, color: 'var(--accent-text)', 'border-color': 'var(--accent)', background: 'var(--accent-bg)' }} onClick={() => void openRunReport(reportRef(), 'report')}>
                  {t('tests.view_report')}
                </button>
                <button type="button" data-tests-folder style={BTN} onClick={() => void openRunReport(reportRef(), 'folder')}>
                  {t('tests.show_folder')}
                </button>
                <Show when={fin().video}>
                  <button type="button" data-tests-video style={BTN} onClick={() => void openRunReport(reportRef(), 'video')}>
                    {t('tests.watch_video')}
                  </button>
                </Show>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </section>
  );
};

/* ── Detail ───────────────────────────────────────────────────────────────── */

const History: Component<{ runs: TestRunBrief[] }> = (props) => (
  <section aria-labelledby="tests-history-title" data-tests-history style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
    <h3 id="tests-history-title" style={{ ...LABEL, margin: '0' }}>{t('tests.history')}</h3>
    <Show when={props.runs.length > 0} fallback={<div style={HINT}>{t('tests.history_empty')}</div>}>
      <ul style={{ 'list-style': 'none', margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
        <For each={props.runs}>
          {(r) => (
            <li data-tests-history-row={r.id} style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '3px 0', 'font-size': 'var(--font-caption)' }}>
              <StatusGlyph status={r.status} />
              <span style={{ flex: '1', color: 'var(--text-secondary)' }}>
                {formatDateTime(r.startedAt, { dateStyle: 'short', timeStyle: 'short' })} · {t('tests.duration_s', { n: (r.durationMs / 1000).toFixed(1) })}
              </span>
              <button type="button" style={LINK_BTN} aria-label={t('tests.view_report_of', { time: formatDateTime(r.startedAt) })} onClick={() => void openRunReport(r.id, 'report')}>
                {t('tests.report_short')}
              </button>
              <button type="button" style={LINK_BTN} aria-label={t('tests.show_folder_of', { time: formatDateTime(r.startedAt) })} onClick={() => void openRunReport(r.id, 'folder')}>
                {t('tests.folder_short')}
              </button>
            </li>
          )}
        </For>
      </ul>
    </Show>
  </section>
);

const TestDetail: Component = () => {
  const d = () => savedTests.detail();
  const test = () => d()?.test ?? null;
  const ticket = createMemo(() => parseTicketRef(test()?.ticket));
  const config = () => savedTests.config();
  const run = createMemo(() => {
    const id = test()?.id;
    return id ? savedTests.latestRun(id) : null;
  });
  const running = () => isRunActive(run());
  const opts = () => savedTests.options();
  const envs = () => config()?.envs ?? [];
  const baseUrl = () => envs().find((e) => e.name === (opts().env || config()?.defaultEnv))?.baseUrl ?? null;
  let backRef: HTMLButtonElement | undefined;
  onMount(() => backRef?.focus({ preventScroll: true }));

  return (
    <div data-tests-detail style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-height': '0' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '8px 12px', 'border-bottom': '1px solid var(--border-subtle)' }}>
        <button ref={backRef} type="button" data-tests-back style={BTN} onClick={() => void selectTest(null)}>
          <span aria-hidden="true">←</span> {t('tests.back')}
        </button>
      </div>
      <div style={{ flex: '1', overflow: 'auto', padding: '12px', display: 'flex', 'flex-direction': 'column', gap: '14px' }}>
        <Switch>
          <Match when={savedTests.detailError()}>
            {(err) => <div role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)' }}>{t('tests.error.get', { error: err() })}</div>}
          </Match>
          <Match when={!test()}>
            <div style={HINT}>{t('common.loading')}</div>
          </Match>
          <Match when={test()}>
            {(tst) => (
              <>
                <header style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                  <h2 data-tests-name style={{ margin: '0', 'font-size': 'var(--font-body)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
                    {tst().name}
                  </h2>
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                    <Show when={ticket()}>
                      {(tk) => (
                        <Show when={tk().url} fallback={<span data-tests-ticket>{tk().label}</span>}>
                          {(url) => (
                            <button type="button" data-tests-ticket-link style={LINK_BTN} title={url()} aria-label={t('tests.open_ticket_named', { ticket: tk().label })} onClick={() => void openTicketUrl(url())}>
                              {tk().label}
                            </button>
                          )}
                        </Show>
                      )}
                    </Show>
                    <Show when={tst().projectRoot}>
                      {(root) => <span title={root()}>{folderName(root())}</span>}
                    </Show>
                    <span>{t(tst().author === 'agent' ? 'tests.author.agent' : 'tests.author.human')}</span>
                    <Show when={tst().temporary}>
                      <TemporaryBadge test={tst()} />
                    </Show>
                  </div>
                  <Show when={tst().credentials.length > 0}>
                    <div style={HINT}>{t('tests.uses_credentials', { names: tst().credentials.join(', ') })}</div>
                  </Show>
                </header>

                <fieldset disabled={running()} data-tests-options style={{ border: '1px solid var(--border-subtle)', 'border-radius': '10px', padding: '10px 12px', margin: '0', display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
                  <legend style={{ ...LABEL, padding: '0 4px' }}>{t('tests.options')}</legend>
                  <Show when={envs().length > 0}>
                    <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                      {t('tests.env')}
                      <select data-tests-env style={FIELD} value={opts().env || config()?.defaultEnv || ''} onChange={(e) => setRunOptions({ env: e.currentTarget.value })}>
                        <For each={envs()}>
                          {(env) => <option value={env.name}>{env.name === config()?.defaultEnv ? t('tests.env_default', { name: env.name }) : env.name}</option>}
                        </For>
                      </select>
                      <Show when={baseUrl()}>
                        {(url) => <span class="mono" style={{ 'font-size': '10.5px', color: 'var(--text-ghost)', 'overflow-wrap': 'anywhere' }}>{url()}</span>}
                      </Show>
                    </label>
                  </Show>
                  <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                    {t('tests.record')}
                    <select data-tests-record style={FIELD} value={opts().record} onChange={(e) => setRunOptions({ record: e.currentTarget.value as TestRecordMode })}>
                      <For each={RECORD_MODES}>{(m) => <option value={m}>{t(`tests.record.${m}`)}</option>}</For>
                    </select>
                  </label>
                  <label style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                    <span style={{ display: 'flex', 'justify-content': 'space-between' }}>
                      <span>{t('tests.slow_mo')}</span>
                      <span class="mono" data-tests-slow-mo-value>{t('tests.ms', { n: String(opts().slowMoMs) })}</span>
                    </span>
                    <input
                      type="range"
                      data-tests-slow-mo
                      min={SLOW_MO_MIN_MS}
                      max={SLOW_MO_MAX_MS}
                      step={SLOW_MO_STEP_MS}
                      value={opts().slowMoMs}
                      aria-valuetext={t('tests.ms', { n: String(opts().slowMoMs) })}
                      onInput={(e) => setRunOptions({ slowMoMs: Number(e.currentTarget.value) })}
                      style={{ 'accent-color': 'var(--accent)' }}
                    />
                  </label>
                  <label style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" data-tests-step-mode checked={opts().stepMode} onChange={(e) => setRunOptions({ stepMode: e.currentTarget.checked })} style={{ 'accent-color': 'var(--accent)' }} />
                    {t('tests.step_mode')}
                  </label>
                </fieldset>

                <button
                  type="button"
                  data-tests-play
                  disabled={running() || savedTests.busy()}
                  onClick={() => void playSelected()}
                  aria-describedby="tests-play-hint"
                  style={{
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'center',
                    gap: '10px',
                    padding: '12px 16px',
                    'border-radius': '12px',
                    border: 'none',
                    background: running() || savedTests.busy() ? 'var(--surface-2)' : 'var(--accent)',
                    color: running() || savedTests.busy() ? 'var(--text-muted)' : '#fff',
                    'font-size': 'var(--font-body)',
                    'font-weight': 'var(--font-weight-bold)',
                    'font-family': 'inherit',
                    cursor: running() || savedTests.busy() ? 'not-allowed' : 'pointer',
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                  {running() ? t('tests.playing') : t('tests.play')}
                </button>
                <div id="tests-play-hint" style={{ ...HINT, 'margin-top': '-8px' }}>{t('tests.play_hint')}</div>

                <Show when={savedTests.actionError()}>
                  {(err) => (
                    <div role="alert" data-tests-action-error style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'align-items': 'flex-start' }}>
                      <span style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'overflow-wrap': 'anywhere' }}>{err()}</span>
                      <Show when={savedTests.needsDeveloperMode()}>
                        <button type="button" data-tests-open-developer style={BTN} onClick={() => openSettingsTab(OPEN_SETTINGS_EVENT, 'developer')}>
                          {t('tests.open_developer_settings')}
                        </button>
                      </Show>
                    </div>
                  )}
                </Show>

                <Show when={run()}>{(r) => <RunPanel run={r()} />}</Show>

                <History runs={d()?.runs ?? []} />

                <details data-tests-source>
                  <summary style={{ ...LABEL, cursor: 'pointer' }}>{t('tests.source')}</summary>
                  <pre class="mono" style={{ margin: '6px 0 0', padding: '8px', background: 'var(--surface-2)', 'border-radius': '6px', 'font-size': '10.5px', color: 'var(--text-secondary)', overflow: 'auto', 'max-height': '240px' }}>
                    {d()?.source ?? ''}
                  </pre>
                </details>
              </>
            )}
          </Match>
        </Switch>
      </div>
    </div>
  );
};

/* ── Body ─────────────────────────────────────────────────────────────────── */

export const TestsPanelBody: Component = () => {
  onMount(() => {
    if (!savedTests.loaded()) void refreshTests();
  });
  return (
    <div data-tests-panel style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-height': '0', background: 'var(--panel-bg)', color: 'var(--text-primary)' }}>
      <Show when={savedTests.selectedId()} fallback={<TestList />}>
        <TestDetail />
      </Show>
    </div>
  );
};

export default TestsPanelBody;
