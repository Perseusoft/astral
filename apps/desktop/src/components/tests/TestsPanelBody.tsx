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
 * The same holds for #36: the protected-env confirmation is an inline box in
 * the panel (never a dialog or overlay), and the env editor and a collection
 * run are screens of the panel, like a test.
 *
 * Issue #36 adds collections (grouped first, each with ▶ for the whole
 * collection and a live run screen), a per-project env picker that says
 * plainly which envs are protected, history dots per test, and the editor
 * of a project's envs.
 */

import { type Component, For, Index, Match, Show, Switch, createEffect, createMemo, createSignal, onMount, untrack } from 'solid-js';

import { t } from '../../i18n';
import { openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import type {
  AstralEnv,
  AstralProjectConfig,
  CollectionRun,
  CollectionTestResult,
  SavedTest,
  TestHistoryEntry,
  TestRecordMode,
  TestRunBrief,
} from '../../lib/commands';
import { formatDateTime } from '../../lib/format-locale';
import {
  RECORD_MODES,
  SLOW_MO_MAX_MS,
  SLOW_MO_MIN_MS,
  SLOW_MO_STEP_MS,
  currentCollectionTest,
  envDraftsOf,
  folderName,
  groupByCollection,
  historyDots,
  hoursLeft,
  isBlockedOn,
  isCollectionRunActive,
  isEnvProtected,
  isRunActive,
  validateEnvDrafts,
  lastRunGlyph,
  parseTicketRef,
  runProgress,
  sameRoot,
  toMs,
  type CollectionGroup,
  type EnvDraft,
  type RunView,
  type StepView,
  type TestGroup,
} from '../../lib/saved-tests';
import {
  cancelPending,
  chooseEnv,
  closeCollectionView,
  closeEnvEditor,
  confirmPending,
  openCollectionReport,
  openCollectionView,
  openEnvEditor,
  openRunReport,
  openTicketUrl,
  setReadOnlyApproval,
  pauseRun,
  refreshTests,
  requestPlayCollection,
  requestPlaySelected,
  resumeRun,
  saveEnvs,
  savedTests,
  selectTest,
  setPanelEnv,
  setRunOptions,
  stepRun,
  stopCollection,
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

/* ── #36 bits ─────────────────────────────────────────────────────────────── */

const WARN = 'var(--amber)';

/** The env as an `<option>` label: protected envs say so in words and with a lock. */
function envOptionLabel(env: AstralEnv, envs: readonly AstralEnv[], defaultEnv: string | undefined): string {
  const base = env.name === defaultEnv ? t('tests.env_default', { name: env.name }) : env.name;
  return isEnvProtected(env, envs) ? t('tests.env_option_protected', { name: base }) : base;
}

const ProtectedBadge: Component<{ env: AstralEnv }> = (props) => (
  <span
    data-tests-env-protected={props.env.name}
    title={t('tests.protected_tip')}
    style={{
      display: 'inline-flex',
      'align-items': 'center',
      gap: '4px',
      'font-size': '10px',
      'font-weight': '700',
      padding: '1px 7px',
      'border-radius': '999px',
      border: `1px solid ${WARN}`,
      color: WARN,
      'white-space': 'nowrap',
    }}
  >
    <span aria-hidden="true">🔒</span>
    {t('tests.protected')}
  </span>
);

/** The last results, newest first: shape + colour, each with its date and status in words. */
const HistoryDots: Component<{ entries: readonly TestHistoryEntry[]; env?: string }> = (props) => {
  const dots = createMemo(() => historyDots(props.entries));
  return (
    <Show when={dots().length > 0}>
      <span
        role="list"
        data-tests-dots
        aria-label={props.env ? t('tests.recent_runs_on', { env: props.env }) : t('tests.recent_runs')}
        style={{ display: 'inline-flex', gap: '3px', 'align-items': 'center', 'flex-shrink': '0' }}
      >
        <For each={dots()}>
          {(dot) => {
            const label = () => t('tests.dot_label', { status: statusLabel(dot.status), time: formatDateTime(dot.at, { dateStyle: 'short', timeStyle: 'short' }) });
            return (
              <span role="listitem" data-tests-dot={dot.status} aria-label={label()} title={label()} style={{ color: dot.color, 'font-size': '9px', 'line-height': '1' }}>
                <span aria-hidden="true">{dot.glyph}</span>
              </span>
            );
          }}
        </For>
      </span>
    </Show>
  );
};

/** The inline confirmation before a run on a protected env (no dialog: native webviews would hide it). */
const ConfirmBox: Component = () => (
  <Show when={savedTests.pendingConfirm()}>
    {(p) => (
      <section
        data-tests-confirm={p().kind}
        role="alert"
        aria-labelledby="tests-confirm-title"
        style={{ border: `1px solid ${WARN}`, 'border-radius': '10px', padding: '10px 12px', display: 'flex', 'flex-direction': 'column', gap: '6px', background: 'var(--surface-2)' }}
      >
        <h3 id="tests-confirm-title" style={{ margin: '0', 'font-size': 'var(--font-small)', color: WARN, 'font-weight': 'var(--font-weight-bold)' }}>
          <span aria-hidden="true">🔒 </span>
          {t('tests.confirm.title', { env: p().env.name })}
        </h3>
        <div class="mono" data-tests-confirm-url style={{ 'font-size': '10.5px', color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere' }}>
          {p().env.baseUrl}
        </div>
        <div style={HINT}>{t('tests.confirm.read_only')}</div>
        <Show when={(() => { const v = p(); return v.kind === 'collection' ? v : null; })()}>
          {(c) => (
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'font-size': 'var(--font-caption)' }}>
              <div data-tests-confirm-runs>{t('tests.confirm.will_run', { n: String(c().run.length), names: c().run.join(', ') || '—' })}</div>
              <Show when={c().skip.length > 0}>
                <div data-tests-confirm-skips style={{ color: WARN }}>{t('tests.confirm.will_skip', { n: String(c().skip.length), names: c().skip.join(', ') })}</div>
              </Show>
            </div>
          )}
        </Show>
        <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
          <button type="button" data-tests-confirm-run style={{ ...BTN, color: WARN, 'border-color': WARN }} onClick={() => void confirmPending()}>
            {t('tests.confirm.run', { env: p().env.name })}
          </button>
          <button type="button" data-tests-confirm-cancel style={BTN} onClick={() => cancelPending()}>
            {t('tests.confirm.cancel')}
          </button>
        </div>
      </section>
    )}
  </Show>
);

/** Errors of the list and collection screens (a refused collection run, a report that would not open). */
const CollectionError: Component = () => (
  <Show when={savedTests.collectionError()}>
    {(err) => (
      <div role="alert" data-tests-collection-error style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'align-items': 'flex-start', padding: '6px 12px' }}>
        <span style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'overflow-wrap': 'anywhere' }}>{err()}</span>
        <Show when={savedTests.needsDeveloperMode()}>
          <button type="button" data-tests-open-developer style={BTN} onClick={() => openSettingsTab(OPEN_SETTINGS_EVENT, 'developer')}>
            {t('tests.open_developer_settings')}
          </button>
        </Show>
      </div>
    )}
  </Show>
);

/* ── List ─────────────────────────────────────────────────────────────────── */

const TestRow: Component<{ test: SavedTest; willSkip?: boolean }> = (props) => {
  const test = () => props.test;
  return (
    <li>
      <button
        type="button"
        data-tests-row={test().id}
        onClick={() => void selectTest(test().id)}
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
          <Show when={savedTests.activeRun(test().id)} fallback={<StatusGlyph status={test().lastRun?.status} />}>
            <StatusGlyph status="running" />
          </Show>
        </span>
        <span style={{ flex: '1', 'min-width': '0' }}>
          <span style={{ display: 'block', 'font-size': 'var(--font-small)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {test().name}
          </span>
          <span style={{ display: 'block', 'font-size': '10px', color: 'var(--text-ghost)' }}>
            {t(test().author === 'agent' ? 'tests.author.agent' : 'tests.author.human')}
            <Show when={test().readOnly}> · {t('tests.read_only')}</Show>
            <Show when={toMs(test().lastRun?.at)}>
              {(at) => <> · {t('tests.last_run_at', { time: formatDateTime(at(), { dateStyle: 'short', timeStyle: 'short' }) })}</>}
            </Show>
          </span>
          <Show when={props.willSkip}>
            <span data-tests-will-skip style={{ display: 'block', 'font-size': '10px', color: WARN }}>
              {t('tests.will_skip')}
            </span>
          </Show>
        </span>
        <HistoryDots entries={savedTests.recentFor(test())} env={test().projectRoot ? savedTests.panelEnv(test().projectRoot!)?.name : undefined} />
        <Show when={test().temporary}>
          <TemporaryBadge test={test()} />
        </Show>
      </button>
      <ReadOnlyApproval test={test()} />
    </li>
  );
};

/**
 * The test's own `readOnly` claim is not enough to run on a protected env: the
 * user approves it here (Rust asks in a native dialog). Nothing renders for a
 * test that does not declare it.
 */
const ReadOnlyApproval: Component<{ test: SavedTest }> = (props) => {
  const busy = () => savedTests.approvalBusy(props.test.id);
  return (
    <Show when={props.test.readOnlyDeclared || props.test.readOnlyApproved}>
      <div data-tests-approval={props.test.id} style={{ padding: '0 12px 6px 42px', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
        <Show
          when={props.test.readOnlyApproved}
          fallback={
            <>
              <div style={{ 'font-size': '10px', color: 'var(--text-ghost)' }}>{t('tests.approve.explain')}</div>
              <div>
                <button
                  type="button"
                  data-tests-approve={props.test.id}
                  disabled={busy()}
                  style={LINK_BTN}
                  onClick={() => void setReadOnlyApproval(props.test, true)}
                >
                  {t('tests.approve.action')}
                </button>
              </div>
            </>
          }
        >
          <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '10px', color: 'var(--text-muted)' }}>
            <span data-tests-approved={props.test.id}>{t('tests.approve.approved')}</span>
            <button
              type="button"
              data-tests-revoke={props.test.id}
              disabled={busy()}
              style={LINK_BTN}
              onClick={() => void setReadOnlyApproval(props.test, false)}
            >
              {t('tests.approve.revoke')}
            </button>
          </div>
        </Show>
        <Show when={savedTests.approvalError(props.test.id)}>
          {(err) => (
            <div role="alert" data-tests-approval-error style={{ 'font-size': '10px', color: WARN }}>
              {err()}
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
};

/** A project's env picker for the list (collection runs and history dots), and its env editor. */
const ProjectBar: Component<{ config: AstralProjectConfig }> = (props) => {
  const root = () => props.config.projectRoot;
  const env = () => savedTests.panelEnv(root());
  const id = () => `tests-penv-${root().replace(/[^A-Za-z0-9_-]/g, '_')}`;
  return (
    <div data-tests-project={root()} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', padding: '8px 12px', 'border-bottom': '1px solid var(--border-subtle)' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
        <label for={id()} style={{ ...LABEL, flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }} title={root()}>
          {t('tests.project_env', { project: props.config.project || folderName(root()) })}
        </label>
        <button type="button" data-tests-edit-envs={root()} style={{ ...LINK_BTN, 'font-size': '10.5px' }} aria-label={t('tests.envs.edit_named', { project: props.config.project || folderName(root()) })} onClick={() => openEnvEditor(root())}>
          {t('tests.envs.edit')}
        </button>
      </div>
      <Show when={props.config.envs.length > 0} fallback={<div style={HINT}>{t('tests.envs.none')}</div>}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
          <select
            id={id()}
            data-tests-panel-env={root()}
            style={{ ...FIELD, flex: '1', 'min-width': '0', ...(savedTests.isPanelEnvProtected(root()) ? { 'border-color': WARN, color: WARN } : {}) }}
            value={env()?.name ?? ''}
            onChange={(e) => setPanelEnv(root(), e.currentTarget.value)}
          >
            <For each={props.config.envs}>{(e) => <option value={e.name}>{envOptionLabel(e, props.config.envs, props.config.defaultEnv)}</option>}</For>
          </select>
          <Show when={savedTests.isPanelEnvProtected(root()) && env()}>{(e) => <ProtectedBadge env={e()} />}</Show>
        </div>
        <Show when={env()}>{(e) => <span class="mono" style={{ 'font-size': '10.5px', color: 'var(--text-ghost)', 'overflow-wrap': 'anywhere' }}>{e().baseUrl}</span>}</Show>
      </Show>
    </div>
  );
};

const CollectionSection: Component<{ group: CollectionGroup }> = (props) => {
  const g = () => props.group;
  const cfg = () => savedTests.configFor(g().projectRoot);
  const env = () => savedTests.panelEnv(g().projectRoot);
  const envs = () => cfg()?.envs ?? [];
  const willSkip = (test: SavedTest) => isBlockedOn(test, env(), envs());
  const runnable = () => g().tests.filter((x) => !willSkip(x)).length;
  const latest = () => savedTests.latestCollectionRun(g().projectRoot, g().collection.id);
  const active = () => isCollectionRunActive(latest());
  const headingId = () => `tests-col-${g().key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const disabled = () => active() || savedTests.busy() || runnable() === 0;
  return (
    <section aria-labelledby={headingId()} data-tests-collection={g().collection.id} style={{ 'margin-bottom': '6px' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '6px 12px 2px' }}>
        <h3 id={headingId()} style={{ ...LABEL, margin: '0', flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
          {t('tests.group.collection', { name: g().collection.name })}
          <span style={{ 'font-weight': '400', 'text-transform': 'none', 'letter-spacing': '0' }}> · {t('tests.collection_count', { n: String(g().tests.length) })}</span>
        </h3>
        <Show when={latest()}>
          {(r) => (
            <button type="button" data-tests-collection-view={r().collectionRunId} style={{ ...LINK_BTN, 'font-size': '10.5px' }} onClick={() => openCollectionView(r().collectionRunId)}>
              {active() ? t('tests.collection_view_live') : t('tests.collection_view_last', { status: t(`tests.col_status.${r().status}`) })}
            </button>
          )}
        </Show>
        <button
          type="button"
          data-tests-collection-play={g().collection.id}
          disabled={disabled()}
          aria-label={t('tests.collection_play_named', { name: g().collection.name })}
          title={runnable() === 0 && g().tests.length > 0 ? t('tests.collection_nothing_runnable') : undefined}
          style={{ ...BTN, ...(disabled() ? { opacity: '0.5', cursor: 'not-allowed' } : { color: 'var(--accent-text)', 'border-color': 'var(--accent)' }) }}
          onClick={() => void requestPlayCollection(g().projectRoot, g().collection.id)}
        >
          <span aria-hidden="true">▶</span> {active() ? t('tests.playing') : t('tests.play')}
        </button>
      </div>
      <Show when={runnable() === 0 && g().tests.length > 0}>
        <div data-tests-collection-blocked style={{ ...HINT, color: WARN, padding: '0 12px 0 18px' }}>{t('tests.collection_nothing_runnable')}</div>
      </Show>
      <Show when={g().missing.length > 0}>
        <div data-tests-collection-missing style={{ ...HINT, color: 'var(--red)', padding: '0 12px 0 18px' }}>{t('tests.collection_missing', { ids: g().missing.join(', ') })}</div>
      </Show>
      <ul style={{ 'list-style': 'none', margin: '0', padding: '0' }}>
        <For each={g().tests}>{(test) => <TestRow test={test} willSkip={willSkip(test)} />}</For>
      </ul>
    </section>
  );
};

const GroupSection: Component<{ group: TestGroup }> = (props) => {
  const group = () => props.group;
  const headingId = () => `tests-group-${group().key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  return (
    <section aria-labelledby={headingId()} data-tests-group={group().key} style={{ 'margin-bottom': '6px' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '6px 12px 2px' }}>
        <h3 id={headingId()} style={{ ...LABEL, margin: '0', flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
          {group().kind === 'ticket'
            ? t('tests.group.ticket', { ticket: group().label })
            : group().kind === 'project'
              ? t('tests.group.project', { project: group().label })
              : t('tests.group.other')}
        </h3>
        <Show when={group().ticket?.url}>
          {(url) => (
            <button
              type="button"
              data-tests-group-ticket={group().label}
              style={{ ...LINK_BTN, 'font-size': '10.5px' }}
              aria-label={t('tests.open_ticket_named', { ticket: group().label })}
              onClick={() => void openTicketUrl(url())}
            >
              {t('tests.open_ticket')}
            </button>
          )}
        </Show>
      </div>
      <ul style={{ 'list-style': 'none', margin: '0', padding: '0' }}>
        <For each={group().tests}>{(test) => <TestRow test={test} />}</For>
      </ul>
    </section>
  );
};

const TestList: Component = () => {
  const configs = createMemo(() => savedTests.configs().filter((c) => savedTests.list().some((x) => sameRoot(x.projectRoot, c.projectRoot))));
  const grouped = createMemo(() => groupByCollection(savedTests.list(), configs().map((c) => ({ projectRoot: c.projectRoot, collections: c.collections ?? [] }))));
  return (
    <div data-tests-list style={{ display: 'flex', 'flex-direction': 'column', 'min-height': '0', flex: '1' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '8px 12px', 'border-bottom': '1px solid var(--border-subtle)' }}>
        <span style={{ ...HINT, flex: '1' }}>{t('tests.count', { n: String(savedTests.list().length) })}</span>
        <button type="button" data-tests-refresh style={BTN} onClick={() => void refreshTests({ reloadConfigs: true })}>
          {t('tests.refresh')}
        </button>
      </div>
      <For each={configs()}>{(cfg) => <ProjectBar config={cfg} />}</For>
      <Show when={savedTests.pendingConfirm()?.kind === 'collection'}>
        <div style={{ padding: '8px 12px 0' }}>
          <ConfirmBox />
        </div>
      </Show>
      <CollectionError />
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
            <For each={grouped().collections}>{(group) => <CollectionSection group={group} />}</For>
            <Show when={grouped().collections.length > 0 && grouped().rest.length > 0}>
              <div data-tests-other-heading style={{ ...LABEL, padding: '10px 12px 0', 'border-top': '1px solid var(--border-subtle)', 'margin-top': '4px' }}>{t('tests.not_in_collection')}</div>
            </Show>
            <For each={grouped().rest}>{(group) => <GroupSection group={group} />}</For>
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
  const selectedEnv = () => savedTests.selectedEnv();
  const baseUrl = () => selectedEnv()?.baseUrl ?? null;
  const blocked = () => savedTests.selectedBlocked();
  const playDisabled = () => running() || savedTests.busy() || blocked();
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
                      <select
                        data-tests-env
                        style={{ ...FIELD, ...(savedTests.isSelectedEnvProtected() ? { 'border-color': WARN, color: WARN } : {}) }}
                        value={selectedEnv()?.name ?? (opts().env || config()?.defaultEnv || '')}
                        onChange={(e) => chooseEnv(e.currentTarget.value)}
                      >
                        <For each={envs()}>{(env) => <option value={env.name}>{envOptionLabel(env, envs(), config()?.defaultEnv)}</option>}</For>
                      </select>
                      <span style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap' }}>
                        <Show when={savedTests.isSelectedEnvProtected() && selectedEnv()}>{(e) => <ProtectedBadge env={e()} />}</Show>
                        <Show when={baseUrl()}>
                          {(url) => <span class="mono" style={{ 'font-size': '10.5px', color: 'var(--text-ghost)', 'overflow-wrap': 'anywhere' }}>{url()}</span>}
                        </Show>
                      </span>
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
                  disabled={playDisabled()}
                  onClick={() => void requestPlaySelected()}
                  aria-describedby={blocked() ? 'tests-play-blocked tests-play-hint' : 'tests-play-hint'}
                  style={{
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'center',
                    gap: '10px',
                    padding: '12px 16px',
                    'border-radius': '12px',
                    border: 'none',
                    background: playDisabled() ? 'var(--surface-2)' : 'var(--accent)',
                    color: playDisabled() ? 'var(--text-muted)' : '#fff',
                    'font-size': 'var(--font-body)',
                    'font-weight': 'var(--font-weight-bold)',
                    'font-family': 'inherit',
                    cursor: playDisabled() ? 'not-allowed' : 'pointer',
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                  {running() ? t('tests.playing') : t('tests.play')}
                </button>
                <Show when={blocked()}>
                  <div id="tests-play-blocked" data-tests-blocked style={{ ...HINT, color: WARN, 'margin-top': '-8px' }}>
                    {t('tests.blocked_protected', { env: selectedEnv()?.name ?? '' })}
                  </div>
                </Show>
                <div id="tests-play-hint" style={{ ...HINT, 'margin-top': '-8px' }}>{t('tests.play_hint')}</div>
                <Show when={savedTests.pendingConfirm()?.kind === 'test'}>
                  <ConfirmBox />
                </Show>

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

                <Show when={savedTests.detailHistory().length > 0}>
                  <div data-tests-detail-dots style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                    <span>{t('tests.recent_runs_on', { env: selectedEnv()?.name ?? opts().env ?? '' })}</span>
                    <HistoryDots entries={savedTests.detailHistory()} env={selectedEnv()?.name} />
                  </div>
                </Show>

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

/* ── Collection run (#36) ─────────────────────────────────────────────────── */

const COL_ICON: Record<CollectionTestResult['status'], string> = {
  pending: '○',
  running: '▶',
  passed: '✓',
  failed: '✕',
  stopped: '⏹',
  skipped: '⤼',
};

const COL_COLOR: Record<CollectionTestResult['status'], string> = {
  pending: 'var(--text-ghost)',
  running: 'var(--accent-text)',
  passed: 'var(--green)',
  failed: 'var(--red)',
  stopped: 'var(--text-muted)',
  skipped: WARN,
};

const CollectionRunView: Component<{ run: CollectionRun }> = (props) => {
  const run = () => props.run;
  const active = () => isCollectionRunActive(run());
  const cur = () => currentCollectionTest(run());
  const replay = () => {
    const id = cur()?.replayId;
    return id ? savedTests.run(id) : null;
  };
  const done = () => run().perTest.filter((p) => p.status !== 'pending' && p.status !== 'running').length;
  let backRef: HTMLButtonElement | undefined;
  onMount(() => backRef?.focus({ preventScroll: true }));
  return (
    <div data-tests-collection-run={run().collectionRunId} data-status={run().status} style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-height': '0' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '8px 12px', 'border-bottom': '1px solid var(--border-subtle)' }}>
        <button ref={backRef} type="button" data-tests-back style={BTN} onClick={() => closeCollectionView()}>
          <span aria-hidden="true">←</span> {t('tests.back')}
        </button>
      </div>
      <div style={{ flex: '1', overflow: 'auto', padding: '12px', display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
        <header style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
          <h2 data-tests-collection-name style={{ margin: '0', 'font-size': 'var(--font-body)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('tests.group.collection', { name: run().name })}
          </h2>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
            <Show when={run().env}>{(e) => <span>{t('tests.env')}: {e()}</span>}</Show>
            <Show when={run().protected && run().env}>
              {(e) => <ProtectedBadge env={{ name: e(), baseUrl: run().baseUrl ?? '', origin: '', protected: true }} />}
            </Show>
            <Show when={run().baseUrl}>{(u) => <span class="mono" style={{ 'font-size': '10.5px', 'overflow-wrap': 'anywhere' }}>{u()}</span>}</Show>
            <Show when={run().startedBy && run().startedBy !== 'Astral'}>
              <span data-tests-started-by style={{ color: 'var(--accent-text)' }}>{t('tests.started_by', { client: run().startedBy! })}</span>
            </Show>
          </div>
          <span role="status" aria-live="polite" data-tests-collection-phase style={{ 'font-size': 'var(--font-caption)', color: run().status === 'failed' ? 'var(--red)' : run().status === 'passed' ? 'var(--green)' : 'var(--text-secondary)' }}>
            {t(`tests.col_phase.${run().status}`, { done: String(done()), total: String(run().total) })}
          </span>
        </header>

        <Show when={active()}>
          <button type="button" data-tests-collection-stop style={{ ...BTN, 'align-self': 'flex-start', color: 'var(--red)', 'border-color': 'var(--red)' }} onClick={() => void stopCollection(run().collectionRunId)}>
            <span aria-hidden="true">⏹</span> {t('tests.collection_stop')}
          </button>
        </Show>

        <CollectionError />
        <Show when={savedTests.actionError()}>
          {(err) => <div role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'overflow-wrap': 'anywhere' }}>{err()}</div>}
        </Show>

        <ol data-tests-collection-tests aria-label={t('tests.collection_tests')} style={{ 'list-style': 'none', margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
          <For each={run().perTest}>
            {(p, i) => {
              const isCurrent = () => active() && p.status === 'running';
              return (
                <li
                  data-tests-col-test={p.id}
                  data-status={p.status}
                  aria-current={isCurrent() ? 'step' : undefined}
                  style={{
                    display: 'flex',
                    gap: '8px',
                    'align-items': 'flex-start',
                    padding: '4px 8px',
                    'border-radius': '6px',
                    background: isCurrent() ? 'var(--accent-bg)' : 'transparent',
                    border: `1px solid ${isCurrent() ? 'var(--accent)' : 'transparent'}`,
                  }}
                >
                  <span aria-hidden="true" style={{ width: '14px', 'flex-shrink': '0', 'text-align': 'center', color: COL_COLOR[p.status], 'font-weight': '700' }}>
                    {COL_ICON[p.status]}
                  </span>
                  <span style={{ flex: '1', 'min-width': '0' }}>
                    <span style={{ display: 'block', 'font-size': 'var(--font-small)', color: p.status === 'pending' || p.status === 'skipped' ? 'var(--text-muted)' : 'var(--text-primary)' }}>
                      {i() + 1}. {p.name}
                    </span>
                    <span data-tests-col-test-status style={{ display: 'block', 'font-size': '10px', color: COL_COLOR[p.status] }}>
                      {t(`tests.col_test_status.${p.status}`)}
                      <Show when={p.durationMs > 0 && p.status !== 'running'}> · {t('tests.duration_s', { n: (p.durationMs / 1000).toFixed(1) })}</Show>
                    </span>
                    <Show when={p.reason}>
                      <span data-tests-col-test-reason style={{ display: 'block', 'font-size': '10.5px', color: p.status === 'skipped' ? WARN : 'var(--red)', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>
                        {p.reason}
                      </span>
                    </Show>
                  </span>
                  <Show when={p.runId && p.status !== 'running'}>
                    <button type="button" data-tests-col-test-report={p.id} style={LINK_BTN} aria-label={t('tests.view_report_of_test', { name: p.name })} onClick={() => void openRunReport(p.runId!, 'report')}>
                      {t('tests.report_short')}
                    </button>
                  </Show>
                </li>
              );
            }}
          </For>
        </ol>

        <Show when={active() && replay()}>{(r) => <RunPanel run={r()} />}</Show>

        <Show when={!active()}>
          <div data-tests-collection-summary style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', padding: '8px', background: 'var(--surface-2)', 'border-radius': '8px' }}>
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
              {t('tests.collection_summary', {
                passed: String(run().passed),
                failed: String(run().failed),
                skipped: String(run().skipped),
                duration: (run().durationMs / 1000).toFixed(1),
              })}
            </span>
            <Show when={run().reportId} fallback={<div style={HINT}>{t('tests.no_report')}</div>}>
              {(rid) => (
                <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                  <button type="button" data-tests-collection-report style={{ ...BTN, color: 'var(--accent-text)', 'border-color': 'var(--accent)', background: 'var(--accent-bg)' }} onClick={() => void openCollectionReport(rid(), 'report')}>
                    {t('tests.view_report')}
                  </button>
                  <button type="button" data-tests-collection-folder style={BTN} onClick={() => void openCollectionReport(rid(), 'folder')}>
                    {t('tests.show_folder')}
                  </button>
                </div>
              )}
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
};

/* ── Env editor (#36) ─────────────────────────────────────────────────────── */

const ENV_ERROR_STYLE = { 'font-size': '10.5px', color: 'var(--red)' } as const;

const EnvEditor: Component<{ root: string }> = (props) => {
  const cfg = () => savedTests.configFor(props.root);
  const [drafts, setDrafts] = createSignal<EnvDraft[]>(envDraftsOf(cfg()?.envs ?? []));
  const [defaultEnv, setDefaultEnv] = createSignal<string>(cfg()?.defaultEnv ?? '');
  const [touched, setTouched] = createSignal(false);
  const [tried, setTried] = createSignal(false);
  /** The config may arrive after the editor opened: start from it once, unless the user typed. */
  const [seeded, setSeeded] = createSignal(!!cfg());
  createEffect(() => {
    const c = cfg();
    if (c && !untrack(seeded) && !untrack(touched)) {
      setDrafts(envDraftsOf(c.envs));
      setDefaultEnv(c.defaultEnv ?? '');
      setSeeded(true);
    }
  });
  const check = createMemo(() => validateEnvDrafts(drafts(), defaultEnv()));
  const show = () => tried() || touched();
  const patch = (i: number, p: Partial<EnvDraft>) => {
    setTouched(true);
    setDrafts(drafts().map((d, j) => (j === i ? { ...d, ...p } : d)));
  };
  const remove = (i: number) => {
    setTouched(true);
    const gone = drafts()[i]?.name.trim();
    setDrafts(drafts().filter((_, j) => j !== i));
    if (gone && gone === defaultEnv().trim()) setDefaultEnv('');
  };
  const add = () => {
    setTouched(true);
    setDrafts([...drafts(), { name: '', baseUrl: 'https://', protected: false }]);
  };
  const save = async () => {
    setTried(true);
    if (!check().ok) return;
    if (await saveEnvs(props.root, drafts(), defaultEnv())) closeEnvEditor();
  };
  const name = () => cfg()?.project || folderName(props.root);
  let backRef: HTMLButtonElement | undefined;
  onMount(() => backRef?.focus({ preventScroll: true }));
  return (
    <div data-tests-env-editor={props.root} style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-height': '0' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '8px 12px', 'border-bottom': '1px solid var(--border-subtle)' }}>
        <button ref={backRef} type="button" data-tests-back style={BTN} onClick={() => closeEnvEditor()}>
          <span aria-hidden="true">←</span> {t('tests.back')}
        </button>
      </div>
      <form
        style={{ flex: '1', overflow: 'auto', padding: '12px', display: 'flex', 'flex-direction': 'column', gap: '12px' }}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
          <h2 style={{ margin: '0', 'font-size': 'var(--font-body)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{t('tests.envs.title', { project: name() })}</h2>
          <div style={HINT}>{t('tests.envs.hint')}</div>
        </header>
        <Show when={cfg()?.error}>{(e) => <div role="alert" style={{ ...HINT, color: 'var(--red)' }}>{e()}</div>}</Show>
        <ul style={{ 'list-style': 'none', margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
          <Index each={drafts()}>
            {(d, idx) => {
              const i = () => idx;
              const errs = () => check().rows[i()] ?? {};
              const nameId = () => `tests-envs-name-${i()}`;
              const urlId = () => `tests-envs-url-${i()}`;
              return (
                <li data-tests-env-row={i()} style={{ border: `1px solid ${d().protected ? WARN : 'var(--border-subtle)'}`, 'border-radius': '10px', padding: '8px 10px', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                  <label style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                    {t('tests.envs.name')}
                    <input
                      id={nameId()}
                      data-tests-env-name
                      style={FIELD}
                      value={d().name}
                      aria-invalid={show() && !!errs().name}
                      aria-describedby={show() && errs().name ? `${nameId()}-err` : undefined}
                      onInput={(e) => patch(i(), { name: e.currentTarget.value })}
                    />
                    <Show when={show() && errs().name}>
                      {(code) => <span id={`${nameId()}-err`} data-tests-env-error="name" style={ENV_ERROR_STYLE}>{t(`tests.envs.error.${code()}`)}</span>}
                    </Show>
                  </label>
                  <label style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                    {t('tests.envs.base_url')}
                    <input
                      id={urlId()}
                      data-tests-env-url
                      class="mono"
                      style={FIELD}
                      value={d().baseUrl}
                      inputmode="url"
                      aria-invalid={show() && !!errs().baseUrl}
                      aria-describedby={show() && errs().baseUrl ? `${urlId()}-err` : undefined}
                      onInput={(e) => patch(i(), { baseUrl: e.currentTarget.value })}
                    />
                    <Show when={show() && errs().baseUrl}>
                      {(code) => <span id={`${urlId()}-err`} data-tests-env-error="baseUrl" style={ENV_ERROR_STYLE}>{t(`tests.envs.error.${code()}`)}</span>}
                    </Show>
                  </label>
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
                    <label style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'font-size': 'var(--font-caption)', color: d().protected ? WARN : 'var(--text-secondary)', cursor: 'pointer', flex: '1' }}>
                      <input type="checkbox" data-tests-env-protected-toggle checked={d().protected} onChange={(e) => patch(i(), { protected: e.currentTarget.checked })} style={{ 'accent-color': WARN }} />
                      <span aria-hidden="true">🔒</span> {t('tests.envs.protected_label')}
                    </label>
                    <button type="button" data-tests-env-remove style={{ ...BTN, color: 'var(--red)' }} aria-label={t('tests.envs.remove_named', { name: d().name || t('tests.envs.unnamed') })} onClick={() => remove(i())}>
                      {t('tests.envs.remove')}
                    </button>
                  </div>
                </li>
              );
            }}
          </Index>
        </ul>
        <Show when={drafts().length === 0}>
          <div style={HINT}>{t('tests.envs.none')}</div>
        </Show>
        <Show when={check().tooMany}>
          <div role="alert" style={ENV_ERROR_STYLE}>{t('tests.envs.error.too_many')}</div>
        </Show>
        <button type="button" data-tests-env-add style={{ ...BTN, 'align-self': 'flex-start' }} onClick={add}>
          + {t('tests.envs.add')}
        </button>
        <label style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
          {t('tests.envs.default')}
          <select data-tests-env-default style={FIELD} value={defaultEnv()} onChange={(e) => { setTouched(true); setDefaultEnv(e.currentTarget.value); }}>
            <option value="">{t('tests.envs.default_none')}</option>
            <For each={drafts().filter((x) => x.name.trim())}>{(x) => <option value={x.name.trim()}>{x.name.trim()}</option>}</For>
          </select>
          <Show when={show() && check().defaultEnv}>
            <span data-tests-env-error="default" style={ENV_ERROR_STYLE}>{t('tests.envs.error.default_missing')}</span>
          </Show>
        </label>
        <div style={HINT}>{t('tests.envs.protected_hint')}</div>
        <Show when={savedTests.envSaveError()}>
          {(err) => (
            <div role="alert" data-tests-env-save-error style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'overflow-wrap': 'anywhere' }}>
              {err()}
            </div>
          )}
        </Show>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="submit" data-tests-env-save disabled={savedTests.envSaving()} style={{ ...BTN, color: 'var(--accent-text)', 'border-color': 'var(--accent)', background: 'var(--accent-bg)' }}>
            {savedTests.envSaving() ? t('tests.envs.saving') : t('tests.envs.save')}
          </button>
          <button type="button" data-tests-env-cancel style={BTN} onClick={() => closeEnvEditor()}>
            {t('tests.confirm.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
};

/* ── Body ─────────────────────────────────────────────────────────────────── */

export const TestsPanelBody: Component = () => {
  onMount(() => {
    if (!savedTests.loaded()) void refreshTests();
  });
  const collectionRun = () => {
    const id = savedTests.openCollectionId();
    return id ? savedTests.collectionRun(id) : null;
  };
  return (
    <div data-tests-panel style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-height': '0', background: 'var(--panel-bg)', color: 'var(--text-primary)' }}>
      <Switch fallback={<TestList />}>
        <Match when={savedTests.envEditorRoot()}>{(root) => <EnvEditor root={root()} />}</Match>
        <Match when={collectionRun()}>{(run) => <CollectionRunView run={run()} />}</Match>
        <Match when={savedTests.openCollectionId()}>
          <div style={{ ...HINT, padding: '12px' }}>{t('common.loading')}</div>
        </Match>
        <Match when={savedTests.selectedId()}>
          <TestDetail />
        </Match>
      </Switch>
    </div>
  );
};

export default TestsPanelBody;
