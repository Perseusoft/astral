/**
 * Saved tests (issue #32): the frontend's view of Rust's `tests_*` commands
 * and `tests:*` events, for the Tests panel.
 *
 * Rust owns the scripts, the runs and the evidence. This keeps what the panel
 * draws: the list, the selected test's detail, the options the user picked
 * for the next run, and one `RunView` per run seen — folded from
 * `tests:progress` / `tests:finished` by the pure rules in `lib/saved-tests.ts`.
 *
 * `tests:open` (an agent's `test_open_in_astral`) opens the panel with the
 * test **loaded, not running**: pressing ▶ is the user's call. The one
 * exception is an agent's `play: true`, which Rust only honours with the
 * Tests group on and for a test saved in a project, and starts itself (as
 * `tests_run` would): the event then names the run, and the panel follows it
 * like a ▶ run, saying which client started it.
 *
 * Plain signals with whole-value replacement, as in `store/plugins.ts`.
 */

import { createSignal } from 'solid-js';

import {
  TESTS_FINISHED_EVENT,
  TESTS_OPEN_EVENT,
  TESTS_PROGRESS_EVENT,
  astralConfigGet,
  currentTestsBackend,
  testsGet,
  testsList,
  testsOpenReport,
  testsPause,
  testsResume,
  testsRun,
  testsStep,
  testsStop,
  type AstralProjectConfig,
  type SavedTest,
  type SavedTestDetail,
  type TestRecordMode,
  type TestsFinishedEvent,
  type TestsOpenEvent,
  type TestsOpenPlay,
  type TestsProgressEvent,
} from '../lib/commands';
import { isTauri } from '../lib/platform';
import {
  DEFAULT_SLOW_MO_MS,
  applyFinished,
  applyProgress,
  blankRun,
  clampSlowMo,
  isDeveloperModeError,
  isRecordMode,
  isRunActive,
  releasePause,
  requestPause,
  startRun,
  type RunView,
} from '../lib/saved-tests';
import { t } from '../i18n';
import { dataStore } from './data';

export interface RunOptions {
  /** `''` = the test's/project's default. */
  env: string;
  record: TestRecordMode;
  slowMoMs: number;
  stepMode: boolean;
}

const DEFAULT_OPTIONS: RunOptions = { env: '', record: 'off', slowMoMs: DEFAULT_SLOW_MO_MS, stepMode: false };

const [tests, setTests] = createSignal<SavedTest[]>([]);
const [loaded, setLoaded] = createSignal(false);
const [listError, setListError] = createSignal<string | null>(null);
const [selectedId, setSelectedId] = createSignal<string | null>(null);
const [detail, setDetail] = createSignal<SavedTestDetail | null>(null);
const [detailError, setDetailError] = createSignal<string | null>(null);
const [options, setOptionsSignal] = createSignal<RunOptions>({ ...DEFAULT_OPTIONS });
const [configs, setConfigs] = createSignal<ReadonlyMap<string, AstralProjectConfig>>(new Map());
const [runs, setRuns] = createSignal<ReadonlyMap<string, RunView>>(new Map());
const [actionError, setActionError] = createSignal<string | null>(null);
/** The last `tests_run` was refused because Developer mode (scripts, tests) is off. */
const [needsDeveloperMode, setNeedsDeveloperMode] = createSignal(false);
const [busy, setBusy] = createSignal(false);

/** Only the newest answer to `selectTest` may land. */
let selectSeq = 0;

export const savedTests = {
  list: tests,
  loaded,
  listError,
  selectedId,
  detail,
  detailError,
  options,
  actionError,
  needsDeveloperMode,
  busy,
  /** The selected test's project config, once read. */
  config: (): AstralProjectConfig | null => {
    const root = detail()?.test.projectRoot;
    return root ? (configs().get(root) ?? null) : null;
  },
  run: (runId: string): RunView | null => runs().get(runId) ?? null,
  /** The newest run of a test (active or finished), if this window saw one. */
  latestRun: (testId: string): RunView | null => {
    let best: RunView | null = null;
    for (const r of runs().values()) if (r.testId === testId && (!best || r.startedAt >= best.startedAt)) best = r;
    return best;
  },
  activeRun: (testId: string): RunView | null => {
    const r = savedTests.latestRun(testId);
    return isRunActive(r) ? r : null;
  },
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function setRunOptions(patch: Partial<RunOptions>): void {
  const next = { ...options(), ...patch };
  next.slowMoMs = clampSlowMo(next.slowMoMs);
  if (!isRecordMode(next.record)) next.record = 'off';
  setOptionsSignal(next);
}

function putRun(run: RunView): void {
  const next = new Map(runs());
  next.set(run.runId, run);
  setRuns(next);
}

/* ── Loading ──────────────────────────────────────────────────────────────── */

export async function refreshTests(): Promise<void> {
  try {
    setTests(await testsList());
    setListError(null);
  } catch (error) {
    setListError(message(error));
  } finally {
    setLoaded(true);
  }
}

async function loadConfig(root: string): Promise<AstralProjectConfig | null> {
  try {
    const cfg = await astralConfigGet(root);
    const next = new Map(configs());
    next.set(root, cfg);
    setConfigs(next);
    return cfg;
  } catch (error) {
    console.warn('[tests] astral_config_get failed:', error);
    return null;
  }
}

/**
 * Load a test into the detail view and reset the run options from it. `env`
 * (from `tests:open`) wins over the test's and the project's default.
 */
export async function selectTest(id: string | null, opts: { env?: string; projectRoot?: string } = {}): Promise<void> {
  const seq = ++selectSeq;
  setSelectedId(id);
  setActionError(null);
  setNeedsDeveloperMode(false);
  if (id === null) {
    setDetail(null);
    setDetailError(null);
    return;
  }
  if (detail()?.test.id !== id) setDetail(null);
  try {
    const d = await testsGet(id, opts.projectRoot);
    if (seq !== selectSeq) return;
    setDetail(d);
    setDetailError(null);
    const cfg = d.test.projectRoot ? await loadConfig(d.test.projectRoot) : null;
    if (seq !== selectSeq) return;
    setRunOptions({
      env: opts.env ?? d.test.env ?? cfg?.defaultEnv ?? '',
      record: d.test.record,
      stepMode: false,
    });
  } catch (error) {
    if (seq !== selectSeq) return;
    setDetailError(message(error));
  }
}

/** Re-read the selected test (after a run finished: new history, new last result). */
async function reloadDetail(): Promise<void> {
  const id = selectedId();
  if (!id) return;
  try {
    const d = await testsGet(id, detail()?.test.projectRoot);
    if (selectedId() === id) setDetail(d);
  } catch (error) {
    console.warn('[tests] tests_get failed:', error);
  }
}

/* ── Running ──────────────────────────────────────────────────────────────── */

/** How long to wait for the run's browser panel to appear before giving up. */
export const FOCUS_TAB_TIMEOUT_MS = 4_000;
const FOCUS_TAB_POLL_MS = 100;

/**
 * Put the run's browser panel in front, so the user watches the clicks. Rust
 * creates it (as for an agent's `open_tab`); this waits for it to exist.
 */
export function focusRunTab(tabId: string, timeoutMs = FOCUS_TAB_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const tryFocus = () => {
      const panel = dataStore.panels.find((p) => p.id === tabId);
      if (panel) {
        if (panel.hidden) dataStore.showPanel(panel.id);
        if (panel.minimized) dataStore.toggleMinimize(panel.id);
        dataStore.bringToFront(panel.id);
        resolve(true);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(tryFocus, FOCUS_TAB_POLL_MS);
    };
    tryFocus();
  });
}

/** ▶ — run the selected test with the chosen options. */
export async function playSelected(): Promise<RunView | null> {
  const d = detail();
  if (!d || busy()) return null;
  if (savedTests.activeRun(d.test.id)) return null;
  const o = options();
  setBusy(true);
  setActionError(null);
  setNeedsDeveloperMode(false);
  try {
    const started = await testsRun({
      id: d.test.id,
      env: o.env || undefined,
      record: o.record,
      slowMoMs: o.slowMoMs,
      stepMode: o.stepMode,
      projectRoot: d.test.projectRoot,
    });
    // Events may have beaten the answer here; keep what they said.
    const early = runs().get(started.runId);
    let run = startRun(started, { testId: d.test.id, steps: d.steps, stepMode: o.stepMode, record: o.record, now: Date.now() });
    if (early) run = mergeEarly(early, run);
    putRun(run);
    if (run.tabId) void focusRunTab(run.tabId);
    return run;
  } catch (error) {
    const msg = message(error);
    setNeedsDeveloperMode(isDeveloperModeError(msg));
    setActionError(t('tests.error.run', { error: msg }));
    return null;
  } finally {
    setBusy(false);
  }
}

/**
 * Events can beat `tests_run`'s answer (the run starts before it returns).
 * Keep what they said, laid over the parsed steps.
 */
function mergeEarly(early: RunView, fresh: RunView): RunView {
  const steps = fresh.steps.slice();
  early.steps.forEach((s, i) => {
    steps[i] = { ...s, name: s.name || steps[i]?.name || '' };
  });
  return { ...early, tabId: fresh.tabId, stepMode: fresh.stepMode, record: fresh.record, steps, startedAt: fresh.startedAt };
}

async function control(runId: string, call: (id: string) => Promise<void>, after?: (r: RunView) => RunView): Promise<void> {
  setActionError(null);
  try {
    await call(runId);
    const r = runs().get(runId);
    if (r && after && isRunActive(r)) putRun(after(r));
  } catch (error) {
    setActionError(t('tests.error.control', { error: message(error) }));
  }
}

/** Rust holds before the run's next action; the `paused` event flips the phase. */
export const pauseRun = (runId: string) => control(runId, testsPause, requestPause);
export const resumeRun = (runId: string) => control(runId, testsResume, (r) => releasePause(r, false));
export const stepRun = (runId: string) => control(runId, testsStep, (r) => releasePause(r, true));
export const stopRun = (runId: string) => control(runId, testsStop);

export async function openRunReport(runId: string, what: 'report' | 'folder' | 'video' = 'report'): Promise<void> {
  setActionError(null);
  try {
    await testsOpenReport(runId, what);
  } catch (error) {
    setActionError(t('tests.error.open', { error: message(error) }));
  }
}

/** Open a ticket in the system browser. Only ever handed `parseTicketRef` URLs. */
export async function openTicketUrl(url: string): Promise<void> {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

/* ── Events ───────────────────────────────────────────────────────────────── */

export function applyTestsProgress(e: TestsProgressEvent): void {
  if (!e || typeof e.runId !== 'string' || typeof e.testId !== 'string') return;
  const run = runs().get(e.runId) ?? blankRun(e.runId, e.testId, Date.now());
  putRun(applyProgress(run, e));
}

export function applyTestsFinished(e: TestsFinishedEvent): void {
  if (!e || typeof e.runId !== 'string' || typeof e.testId !== 'string') return;
  const run = runs().get(e.runId) ?? blankRun(e.runId, e.testId, Date.now());
  putRun(applyFinished(run, e));
  void refreshTests();
  if (selectedId() === e.testId) void reloadDetail();
}

function readPlay(p: unknown): TestsOpenPlay | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Partial<TestsOpenPlay>;
  if (typeof o.runId !== 'string' || !o.runId || typeof o.tabId !== 'string') return null;
  return {
    runId: o.runId,
    tabId: o.tabId,
    slowMoMs: typeof o.slowMoMs === 'number' && Number.isFinite(o.slowMoMs) ? o.slowMoMs : DEFAULT_SLOW_MO_MS,
    startedBy: typeof o.startedBy === 'string' && o.startedBy.trim() ? o.startedBy.trim().slice(0, 80) : t('tests.started_by_agent'),
  };
}

/**
 * `tests:open`: show the panel with the test loaded. Starts nothing; with
 * `play`, follows the run Rust already started for the agent, exactly as
 * after ▶ (steps, controls, report), marked with who started it.
 */
export async function applyTestsOpen(e: TestsOpenEvent): Promise<void> {
  if (!e || typeof e.testId !== 'string' || !e.testId) return;
  openTestsPanel();
  const opts: { env?: string; projectRoot?: string } = {};
  if (typeof e.env === 'string' && e.env) opts.env = e.env;
  if (typeof e.projectRoot === 'string' && e.projectRoot) opts.projectRoot = e.projectRoot;
  const play = readPlay(e.play);
  if (play) {
    // Progress may already be flowing; keep it and fold the rest in.
    const early = runs().get(play.runId) ?? blankRun(play.runId, e.testId, Date.now());
    putRun({ ...early, tabId: play.tabId || early.tabId, startedBy: play.startedBy });
    if (play.tabId) void focusRunTab(play.tabId);
  }
  await Promise.all([refreshTests(), selectTest(e.testId, opts)]);
  if (!play) return;
  const d = detail();
  const current = runs().get(play.runId);
  if (!current || !d || d.test.id !== e.testId) return;
  const fresh = startRun({ runId: play.runId, tabId: play.tabId }, { testId: e.testId, steps: d.steps, stepMode: false, record: d.test.record, now: current.startedAt });
  putRun({ ...mergeEarly(current, fresh), startedBy: play.startedBy });
}

/** Open (or bring forward) the Tests panel; loads the list the first time. */
export function openTestsPanel(): string {
  const id = dataStore.openTestsPanel(t('tests.title'));
  if (!loaded()) void refreshTests();
  return id;
}

/**
 * Listen to `tests:*`. Call once from the app shell; returns the cleanup.
 * Uses the backend's own `listen` when it has one (fixtures), Tauri's otherwise.
 */
export function installTestsBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  const backend = currentTestsBackend();
  let disposed = false;
  const stops: Array<() => void> = [];
  const onEvent = (event: string, payload: unknown) => {
    if (event === TESTS_PROGRESS_EVENT) applyTestsProgress(payload as TestsProgressEvent);
    else if (event === TESTS_FINISHED_EVENT) applyTestsFinished(payload as TestsFinishedEvent);
    else if (event === TESTS_OPEN_EVENT) void applyTestsOpen(payload as TestsOpenEvent);
  };
  if (backend.listen) {
    stops.push(backend.listen(onEvent));
  } else if (isTauri()) {
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const pair = await Promise.all(
          [TESTS_PROGRESS_EVENT, TESTS_FINISHED_EVENT, TESTS_OPEN_EVENT].map((name) =>
            listen<unknown>(name, (e) => onEvent(name, e.payload)),
          ),
        );
        if (disposed) {
          pair.forEach((stop) => stop());
          return;
        }
        stops.push(...pair);
      } catch (error) {
        console.warn('[tests] bridge unavailable:', error);
      }
    })();
  }
  return () => {
    disposed = true;
    stops.splice(0).forEach((stop) => stop());
  };
}

/** Cold start, for tests. */
export function resetSavedTestsForTests(): void {
  selectSeq++;
  setTests([]);
  setLoaded(false);
  setListError(null);
  setSelectedId(null);
  setDetail(null);
  setDetailError(null);
  setOptionsSignal({ ...DEFAULT_OPTIONS });
  setConfigs(new Map());
  setRuns(new Map());
  setActionError(null);
  setNeedsDeveloperMode(false);
  setBusy(false);
}
