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
 * Issue #36 adds: collections (`tests:collection` folded per run id, ▶ on a
 * whole collection, its stop), a panel-level env per project (the list's
 * history dots and collection runs use it; the detail's env picker sets it),
 * the protected-env confirmation (asked before any run on a protected env),
 * the recent run history per project and env, and the env editor's save.
 *
 * Plain signals with whole-value replacement, as in `store/plugins.ts`.
 */

import { createSignal } from 'solid-js';

import {
  TESTS_COLLECTION_EVENT,
  TESTS_FINISHED_EVENT,
  TESTS_OPEN_EVENT,
  TESTS_PROGRESS_EVENT,
  astralConfigGet,
  astralEnvsSave,
  currentTestsBackend,
  testsCollectionRun,
  testsCollectionStop,
  testsGet,
  testsHistory,
  testsHistoryRecent,
  testsOpenCollectionReport,
  testsList,
  testsApproveReadOnly,
  testsRevokeReadOnly,
  isReadOnlyCancel,
  isReadOnlyStale,
  testsOpenReport,
  testsPause,
  testsResume,
  testsRun,
  testsStep,
  testsStop,
  type AstralEnv,
  type AstralProjectConfig,
  type CollectionRun,
  type CollectionTestResult,
  type SavedTest,
  type TestHistoryEntry,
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
  currentCollectionTest,
  foldCollectionRun,
  isBlockedOn,
  isCollectionRunActive,
  isDeveloperModeError,
  isEnvProtected,
  latestCollectionRun,
  resolveEnv,
  sameRoot,
  toEnvEdits,
  validateEnvDrafts,
  type EnvDraft,
  isRecordMode,
  isRunActive,
  releasePause,
  requestPause,
  startRun,
  type RunView,
} from '../lib/saved-tests';

/** A run on a protected env, waiting for the user's inline confirmation. */
export type PendingConfirm =
  | { kind: 'test'; testId: string; env: AstralEnv }
  | { kind: 'collection'; projectRoot: string; collectionId: string; name: string; env: AstralEnv; run: string[]; skip: string[] };

/** The recent runs of a project's tests on one env (`tests_history_recent`). */
interface RecentHistory {
  env: string;
  byTest: Record<string, TestHistoryEntry[]>;
}

/** The `recent` key of tests that belong to no project. */
const NO_PROJECT = '';
import { t } from '../i18n';
import { dataStore } from './data';
import { devmcpEnabled } from './devmcp';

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
/* #36 */
const [collectionRuns, setCollectionRuns] = createSignal<ReadonlyMap<string, CollectionRun>>(new Map());
/** Env the user picked per project (`''`/absent = the project's default). */
const [panelEnvs, setPanelEnvs] = createSignal<ReadonlyMap<string, string>>(new Map());
const [recent, setRecent] = createSignal<ReadonlyMap<string, RecentHistory>>(new Map());
const [detailHistory, setDetailHistory] = createSignal<TestHistoryEntry[]>([]);
const [openCollectionId, setOpenCollectionId] = createSignal<string | null>(null);
const [envEditorRoot, setEnvEditorRoot] = createSignal<string | null>(null);
const [pendingConfirm, setPendingConfirm] = createSignal<PendingConfirm | null>(null);
const [collectionError, setCollectionError] = createSignal<string | null>(null);
const [envSaveError, setEnvSaveError] = createSignal<string | null>(null);
const [envSaving, setEnvSaving] = createSignal(false);

/** Collection runs ▶'d from this window (their tab is brought forward). */
const startedHere = new Set<string>();
/** Replays of collection tests already given their parsed steps. */
const seededReplays = new Set<string>();
const recentSeq = new Map<string, number>();
let detailHistorySeq = 0;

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
  /* ── #36 ── */
  configFor: (root: string | undefined | null): AstralProjectConfig | null => {
    if (!root) return null;
    for (const [k, v] of configs()) if (sameRoot(k, root)) return v;
    return null;
  },
  /** Every project config read so far (the list's collections and env pickers). */
  configs: (): AstralProjectConfig[] => [...configs().values()],
  /** The env the user picked for a project's runs and dots; `''` = its default. */
  panelEnvName: (root: string): string => panelEnvs().get(root) ?? '',
  /** The env a project's collection runs and history dots use. */
  panelEnv: (root: string): AstralEnv | null => {
    const cfg = savedTests.configFor(root);
    if (!cfg) return null;
    return resolveEnv(cfg.envs, { asked: panelEnvs().get(root), defaultEnv: cfg.defaultEnv });
  },
  isPanelEnvProtected: (root: string): boolean => {
    const cfg = savedTests.configFor(root);
    return !!cfg && isEnvProtected(savedTests.panelEnv(root), cfg.envs);
  },
  /** The recent results of a test on its project's panel env, newest first. */
  recentFor: (test: Pick<SavedTest, 'id' | 'projectRoot'>): TestHistoryEntry[] =>
    recent().get(test.projectRoot ?? NO_PROJECT)?.byTest[test.id] ?? [],
  /** The selected test's runs on the selected env, newest first. */
  detailHistory,
  /** The env the selected test would run on. */
  selectedEnv: (): AstralEnv | null => {
    const d = detail();
    const cfg = savedTests.config();
    if (!d || !cfg) return null;
    return resolveEnv(cfg.envs, { asked: options().env, testEnv: d.test.env, defaultEnv: cfg.defaultEnv });
  },
  isSelectedEnvProtected: (): boolean => {
    const cfg = savedTests.config();
    return !!cfg && isEnvProtected(savedTests.selectedEnv(), cfg.envs);
  },
  /** The selected test may not run on the selected env (protected, not readOnly). */
  selectedBlocked: (): boolean => {
    const d = detail();
    const cfg = savedTests.config();
    return !!d && !!cfg && isBlockedOn(d.test, savedTests.selectedEnv(), cfg.envs);
  },
  collectionRuns: (): CollectionRun[] => [...collectionRuns().values()],
  collectionRun: (id: string): CollectionRun | null => collectionRuns().get(id) ?? null,
  latestCollectionRun: (root: string, collectionId: string): CollectionRun | null =>
    latestCollectionRun(collectionRuns().values(), root, collectionId),
  /** The collection run the panel shows, if any. */
  openCollectionId,
  envEditorRoot,
  pendingConfirm,
  collectionError,
  envSaveError,
  envSaving,
  approvalError: (id: string): string | undefined => approvalErrors()[id],
  approvalBusy: (id: string): boolean => approvalBusy().has(id),
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why the last approve/revoke failed, per test id (a cancel is not an error). */
const [approvalErrors, setApprovalErrors] = createSignal<Record<string, string>>({});
const [approvalBusy, setApprovalBusy] = createSignal<ReadonlySet<string>>(new Set());

/** Replace the row of `updated`: same id in the same project (two projects may share an id). */
function replaceTest(list: readonly SavedTest[], updated: SavedTest): SavedTest[] {
  return list.map((row) => (isSameTest(row, updated) ? updated : row));
}

function isSameTest(a: SavedTest, b: SavedTest): boolean {
  return a.id === b.id && (a.projectRoot ? sameRoot(a.projectRoot, b.projectRoot) : !b.projectRoot);
}

/** Re-read one test from Rust so the row shows the version on disk. */
async function reloadTest(test: SavedTest): Promise<void> {
  try {
    const fresh = (await testsList(test.projectRoot ? { projectRoot: test.projectRoot } : {})).find((row) => isSameTest(row, test));
    if (fresh) setTests((list) => replaceTest(list, fresh));
  } catch {
    // The inline message already tells the user; a later refresh picks it up.
  }
}

/**
 * Approve or revoke a saved test's `readOnly` claim. Rust shows the native
 * confirmation; the returned `SavedTest` replaces the row. Cancelling the
 * dialog is silent.
 */
export async function setReadOnlyApproval(test: SavedTest, approve: boolean): Promise<void> {
  const id = test.id;
  if (approvalBusy().has(id)) return;
  setApprovalBusy((s) => new Set(s).add(id));
  setApprovalErrors((e) => {
    const { [id]: _drop, ...rest } = e;
    return rest;
  });
  try {
    const updated = approve
      ? await testsApproveReadOnly(id, test.contentHash, test.projectRoot)
      : await testsRevokeReadOnly(id, test.projectRoot);
    setTests((list) => replaceTest(list, updated));
  } catch (error) {
    if (isReadOnlyStale(error)) {
      setApprovalErrors((e) => ({ ...e, [id]: t('tests.approve.stale') }));
      await reloadTest(test);
    } else if (!isReadOnlyCancel(error)) setApprovalErrors((e) => ({ ...e, [id]: message(error) }));
  } finally {
    setApprovalBusy((s) => {
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  }
}

export function setRunOptions(patch: Partial<RunOptions>): void {
  const next = { ...options(), ...patch };
  next.slowMoMs = clampSlowMo(next.slowMoMs);
  if (!isRecordMode(next.record)) next.record = 'off';
  setOptionsSignal(next);
}

function putMap<K, V>(get: () => ReadonlyMap<K, V>, set: (m: ReadonlyMap<K, V>) => void, k: K, v: V): void {
  const next = new Map(get());
  next.set(k, v);
  set(next);
}

function putRun(run: RunView): void {
  const next = new Map(runs());
  next.set(run.runId, run);
  setRuns(next);
}

/* ── Loading ──────────────────────────────────────────────────────────────── */

/**
 * Re-read the list, the configs of its projects (only the ones not read yet,
 * unless `reloadConfigs`: they carry the collections and envs) and the
 * recent history dots.
 */
export async function refreshTests(opts: { reloadConfigs?: boolean } = {}): Promise<void> {
  try {
    setTests(await testsList());
    setListError(null);
  } catch (error) {
    setListError(message(error));
  } finally {
    setLoaded(true);
  }
  const roots = projectRoots();
  await Promise.all(roots.filter((r) => opts.reloadConfigs || !savedTests.configFor(r)).map((r) => loadConfig(r)));
  await refreshRecent();
}

/** The distinct projects of the listed tests. */
function projectRoots(): string[] {
  const out: string[] = [];
  for (const t of tests()) if (t.projectRoot && !out.some((r) => sameRoot(r, t.projectRoot))) out.push(t.projectRoot);
  return out;
}

/** The env name a project's dots are for: the picked one, else its default. */
function panelEnvQuery(root: string): string | undefined {
  return savedTests.panelEnv(root)?.name || panelEnvs().get(root) || undefined;
}

/**
 * Re-read the recent results (history dots) of every listed project on its
 * panel env, or only `root`'s. Tests without a project are read unfiltered.
 */
export async function refreshRecent(root?: string): Promise<void> {
  const roots = root != null ? [root] : [...projectRoots(), ...(tests().some((t) => !t.projectRoot) ? [NO_PROJECT] : [])];
  await Promise.all(
    roots.map(async (r) => {
      const seq = (recentSeq.get(r) ?? 0) + 1;
      recentSeq.set(r, seq);
      const env = r === NO_PROJECT ? undefined : panelEnvQuery(r);
      try {
        const byTest = await testsHistoryRecent({ projectRoot: r === NO_PROJECT ? undefined : r, env, perTest: 5 });
        if (recentSeq.get(r) !== seq) return;
        putMap(recent, setRecent, r, { env: env ?? '', byTest: byTest && typeof byTest === 'object' ? byTest : {} });
      } catch (error) {
        console.warn('[tests] tests_history_recent failed:', error);
      }
    }),
  );
}

/** Re-read the selected test's history on its selected env. */
async function loadDetailHistory(): Promise<void> {
  const d = detail();
  const seq = ++detailHistorySeq;
  if (!d) {
    setDetailHistory([]);
    return;
  }
  const env = savedTests.selectedEnv()?.name || options().env || undefined;
  try {
    const list = await testsHistory({ id: d.test.id, env, projectRoot: d.test.projectRoot, limit: 10 });
    if (seq === detailHistorySeq) setDetailHistory(Array.isArray(list) ? list : []);
  } catch (error) {
    console.warn('[tests] tests_history failed:', error);
    if (seq === detailHistorySeq) setDetailHistory([]);
  }
}

/** The env picker of the list (per project): sets it and re-reads that project's dots. */
export function setPanelEnv(root: string, env: string): void {
  putMap(panelEnvs, setPanelEnvs, root, env);
  setPendingConfirm(null);
  void refreshRecent(root);
}

/**
 * The detail's env picker: the run option, and the panel env of the test's
 * project (one env choice per project across the panel).
 */
export function chooseEnv(env: string): void {
  setRunOptions({ env });
  setPendingConfirm(null);
  const root = detail()?.test.projectRoot;
  if (root) {
    putMap(panelEnvs, setPanelEnvs, root, env);
    void refreshRecent(root);
  }
  void loadDetailHistory();
}

function putConfig(root: string, cfg: AstralProjectConfig): void {
  const next = new Map(configs());
  for (const k of next.keys()) if (sameRoot(k, root)) next.delete(k);
  next.set(root, { ...cfg, collections: Array.isArray(cfg.collections) ? cfg.collections : [] });
  setConfigs(next);
}

async function loadConfig(root: string): Promise<AstralProjectConfig | null> {
  try {
    const cfg = await astralConfigGet(root);
    putConfig(root, cfg);
    return savedTests.configFor(root);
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
  setPendingConfirm(null);
  setDetailHistory([]);
  if (id === null) {
    setDetail(null);
    setDetailError(null);
    return;
  }
  setOpenCollectionId(null);
  setEnvEditorRoot(null);
  if (detail()?.test.id !== id) setDetail(null);
  try {
    const d = await testsGet(id, opts.projectRoot);
    if (seq !== selectSeq) return;
    setDetail(d);
    setDetailError(null);
    const cfg = d.test.projectRoot ? await loadConfig(d.test.projectRoot) : null;
    if (seq !== selectSeq) return;
    const picked = d.test.projectRoot ? panelEnvs().get(d.test.projectRoot) : undefined;
    setRunOptions({
      env: opts.env ?? (picked || undefined) ?? d.test.env ?? cfg?.defaultEnv ?? '',
      record: d.test.record,
      stepMode: false,
    });
    void loadDetailHistory();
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
  void loadDetailHistory();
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

/**
 * ▶ on the selected test, as the button does: refused while it is blocked on
 * a protected env; on a protected env (readOnly test) the inline
 * confirmation is asked first (`confirmPending` then runs it).
 */
export async function requestPlaySelected(): Promise<RunView | null> {
  const d = detail();
  if (!d || busy() || savedTests.activeRun(d.test.id)) return null;
  if (savedTests.selectedBlocked()) return null;
  const env = savedTests.selectedEnv();
  if (env && savedTests.isSelectedEnvProtected()) {
    setPendingConfirm({ kind: 'test', testId: d.test.id, env });
    return null;
  }
  return playSelected();
}

/** ▶ — run the selected test with the chosen options (no protected-env check: see `requestPlaySelected`). */
export async function playSelected(): Promise<RunView | null> {
  const d = detail();
  if (!d || busy()) return null;
  if (savedTests.activeRun(d.test.id)) return null;
  setPendingConfirm(null);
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

/* ── Collections (#36) ────────────────────────────────────────────────────── */

/**
 * ▶ on a collection, as its button does: on a protected env the inline
 * confirmation (naming what runs and what is skipped) comes first.
 */
export async function requestPlayCollection(projectRoot: string, collectionId: string): Promise<string | null> {
  const cfg = savedTests.configFor(projectRoot);
  const col = cfg?.collections.find((c) => c.id === collectionId);
  if (!cfg || !col || busy()) return null;
  const active = savedTests.latestCollectionRun(projectRoot, collectionId);
  if (isCollectionRunActive(active)) return null;
  const env = savedTests.panelEnv(projectRoot);
  if (env && isEnvProtected(env, cfg.envs)) {
    const byId = new Map(tests().filter((t) => sameRoot(t.projectRoot, projectRoot)).map((t) => [t.id, t]));
    const run: string[] = [];
    const skip: string[] = [];
    for (const id of col.tests) {
      const t = byId.get(id);
      (t && t.readOnly === true ? run : skip).push(t?.name ?? id);
    }
    setPendingConfirm({ kind: 'collection', projectRoot, collectionId, name: col.name, env, run, skip });
    return null;
  }
  return playCollection(projectRoot, collectionId);
}

/** Run a collection on its project's panel env (no protected-env check: see `requestPlayCollection`). */
export async function playCollection(projectRoot: string, collectionId: string): Promise<string | null> {
  if (busy()) return null;
  setPendingConfirm(null);
  setBusy(true);
  setCollectionError(null);
  setNeedsDeveloperMode(false);
  const o = options();
  try {
    const { collectionRunId } = await testsCollectionRun({
      projectRoot,
      collectionId,
      env: panelEnvQuery(projectRoot),
      record: o.record,
      slowMoMs: o.slowMoMs,
    });
    startedHere.add(collectionRunId);
    setSelectedId(null);
    setDetail(null);
    setEnvEditorRoot(null);
    setOpenCollectionId(collectionRunId);
    // Events may have beaten the answer: bring the tab forward now.
    const run = collectionRuns().get(collectionRunId);
    if (run?.tabId && isCollectionRunActive(run)) void focusRunTab(run.tabId);
    return collectionRunId;
  } catch (error) {
    const msg = message(error);
    setNeedsDeveloperMode(isDeveloperModeError(msg));
    setCollectionError(t('tests.error.collection_run', { error: msg }));
    return null;
  } finally {
    setBusy(false);
  }
}

/** The user confirmed the run on a protected env. */
export async function confirmPending(): Promise<void> {
  const p = pendingConfirm();
  if (!p) return;
  setPendingConfirm(null);
  if (p.kind === 'test') {
    if (detail()?.test.id === p.testId) await playSelected();
  } else {
    await playCollection(p.projectRoot, p.collectionId);
  }
}

export function cancelPending(): void {
  setPendingConfirm(null);
}

export async function stopCollection(collectionRunId: string): Promise<void> {
  setCollectionError(null);
  try {
    await testsCollectionStop(collectionRunId);
  } catch (error) {
    setCollectionError(t('tests.error.control', { error: message(error) }));
  }
}

export async function openCollectionReport(reportId: string, what: 'report' | 'folder' = 'report'): Promise<void> {
  setCollectionError(null);
  try {
    await testsOpenCollectionReport(reportId, what);
  } catch (error) {
    setCollectionError(t('tests.error.open', { error: message(error) }));
  }
}

/** Show a collection run (live or done) in the panel. */
export function openCollectionView(collectionRunId: string): void {
  setSelectedId(null);
  setDetail(null);
  setEnvEditorRoot(null);
  setPendingConfirm(null);
  setOpenCollectionId(collectionRunId);
}

export function closeCollectionView(): void {
  setOpenCollectionId(null);
  setCollectionError(null);
}

/* ── Env editor (#36) ─────────────────────────────────────────────────────── */

export function openEnvEditor(root: string): void {
  setEnvSaveError(null);
  setPendingConfirm(null);
  setEnvEditorRoot(root);
  void loadConfig(root);
}

export function closeEnvEditor(): void {
  setEnvEditorRoot(null);
  setEnvSaveError(null);
}

/**
 * Save the editor's envs (the full list) through `astral_envs_save`. Checks
 * them first like Rust does; Rust's own refusal is shown as it says it.
 * `defaultEnv` `''` removes it. True when saved.
 */
export async function saveEnvs(root: string, drafts: readonly EnvDraft[], defaultEnv: string): Promise<boolean> {
  if (envSaving()) return false;
  const check = validateEnvDrafts(drafts, defaultEnv);
  if (!check.ok) {
    setEnvSaveError(t('tests.envs.fix_errors'));
    return false;
  }
  setEnvSaving(true);
  setEnvSaveError(null);
  try {
    const cfg = await astralEnvsSave(root, toEnvEdits(drafts), defaultEnv.trim());
    putConfig(root, cfg);
    const picked = panelEnvs().get(root);
    if (picked && !cfg.envs.some((e) => e.name === picked)) putMap(panelEnvs, setPanelEnvs, root, '');
    const d = detail();
    if (d && sameRoot(d.test.projectRoot, root) && options().env && !cfg.envs.some((e) => e.name === options().env)) {
      setRunOptions({ env: cfg.defaultEnv });
    }
    void refreshRecent(root);
    return true;
  } catch (error) {
    setEnvSaveError(t('tests.envs.error.save', { error: message(error) }));
    return false;
  } finally {
    setEnvSaving(false);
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

/**
 * A collection test started: give its replay the test's parsed steps (as
 * after ▶) so the live step list has names before the events do.
 */
async function seedReplay(col: CollectionRun, test: CollectionTestResult): Promise<void> {
  const replayId = test.replayId;
  if (!replayId || seededReplays.has(replayId)) return;
  seededReplays.add(replayId);
  const now = Date.now();
  const existing = runs().get(replayId) ?? blankRun(replayId, test.id, now);
  putRun({ ...existing, tabId: existing.tabId ?? col.tabId ?? null });
  try {
    const d = await testsGet(test.id, col.projectRoot);
    const current = runs().get(replayId);
    if (!current) return;
    const fresh = startRun({ runId: replayId, tabId: current.tabId ?? col.tabId ?? '' }, { testId: test.id, steps: d.steps, stepMode: false, record: d.test.record, now: current.startedAt });
    putRun(mergeEarly(current, fresh));
  } catch (error) {
    console.warn('[tests] tests_get for a collection test failed:', error);
  }
}

/**
 * `tests:collection`: the whole state of a collection run (also an agent's
 * `collection_run`). Brings its tab forward when it appears or changes for a
 * run the panel started or shows; refreshes the dots when it ends.
 */
export function applyTestsCollection(payload: unknown): void {
  const before = collectionRuns();
  const after = foldCollectionRun(before, payload);
  if (after === before) return;
  setCollectionRuns(after);
  const id = (payload as CollectionRun).collectionRunId;
  const run = after.get(id);
  if (!run) return;
  const prev = before.get(id);
  const active = isCollectionRunActive(run);
  if (active && run.tabId && run.tabId !== prev?.tabId && (startedHere.has(id) || openCollectionId() === id)) {
    void focusRunTab(run.tabId);
  }
  const cur = currentCollectionTest(run);
  if (cur) void seedReplay(run, cur);
  if (!active && (!prev || isCollectionRunActive(prev))) {
    void refreshRecent();
    if (selectedId()) void loadDetailHistory();
  }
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
  if (!devmcpEnabled()) return;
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

/**
 * Open (or bring forward) the Tests panel; loads the list the first time.
 * A developer feature (#158): with Developer mode off it does nothing and
 * returns ''.
 */
export function openTestsPanel(): string {
  if (!devmcpEnabled()) return '';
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
    else if (event === TESTS_COLLECTION_EVENT) applyTestsCollection(payload);
  };
  if (backend.listen) {
    stops.push(backend.listen(onEvent));
  } else if (isTauri()) {
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const pair = await Promise.all(
          [TESTS_PROGRESS_EVENT, TESTS_FINISHED_EVENT, TESTS_OPEN_EVENT, TESTS_COLLECTION_EVENT].map((name) =>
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
  setCollectionRuns(new Map());
  setPanelEnvs(new Map());
  setRecent(new Map());
  setDetailHistory([]);
  setOpenCollectionId(null);
  setEnvEditorRoot(null);
  setPendingConfirm(null);
  setCollectionError(null);
  setEnvSaveError(null);
  setEnvSaving(false);
  startedHere.clear();
  seededReplays.clear();
  recentSeq.clear();
  detailHistorySeq++;
}
