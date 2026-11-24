/**
 * Pure rules behind the Tests panel (issue #32): grouping the list, reading
 * a ticket reference, and folding `tests:progress` / `tests:finished` into
 * the view of one run. Issue #36 adds collections, protected envs, the env
 * editor's validation, `tests:collection` folding and the history dots.
 * No signals, no IPC — `store/saved-tests.ts` owns those.
 */

import type {
  AstralCollection,
  AstralEnv,
  AstralEnvEdit,
  CollectionRun,
  CollectionRunStatus,
  CollectionTestResult,
  CollectionTestStatus,
  SavedTest,
  TestHistoryEntry,
  SavedTestRunStatus,
  TestRecordMode,
  TestsFinishedEvent,
  TestsProgressEvent,
  TestsRunStarted,
} from './commands';

/* ── Run options ──────────────────────────────────────────────────────────── */

export const RECORD_MODES: readonly TestRecordMode[] = ['off', 'steps', 'actions', 'video'];
export const SLOW_MO_MIN_MS = 0;
export const SLOW_MO_MAX_MS = 2000;
export const SLOW_MO_STEP_MS = 100;
export const DEFAULT_SLOW_MO_MS = 600;

export function isRecordMode(v: unknown): v is TestRecordMode {
  return typeof v === 'string' && (RECORD_MODES as readonly string[]).includes(v);
}

/** Into [0, 2000], whole ms; anything unreadable is the default. */
export function clampSlowMo(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_SLOW_MO_MS;
  return Math.min(SLOW_MO_MAX_MS, Math.max(SLOW_MO_MIN_MS, Math.round(n)));
}

/**
 * `tests_run` refuses while Developer mode (with scripts and tests) is off;
 * its message points at Settings → Developer. True for that refusal, so the
 * panel can offer a button that opens it.
 */
export function isDeveloperModeError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /Developer mode|Settings\s*[→›>]\s*Developer|tests are off/i.test(message);
}

/* ── Time ─────────────────────────────────────────────────────────────────── */

/**
 * A timestamp as epoch ms. Rust's contract says epoch ms; an ISO string or
 * epoch seconds are accepted too, so a serde default does not blank the list.
 */
export function toMs(v: number | string | undefined | null): number | null {
  if (v == null) return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return v < 1e11 ? v * 1000 : v;
  }
  const n = Number(v);
  if (v.trim() !== '' && Number.isFinite(n)) return toMs(n);
  const parsed = Date.parse(v);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Whole hours left before a temporary test expires; `0` once it has. `null` = no expiry. */
export function hoursLeft(expiresAt: number | string | undefined, now: number): number | null {
  const at = toMs(expiresAt);
  if (at == null) return null;
  return Math.max(0, Math.ceil((at - now) / 3_600_000));
}

/* ── Tickets ──────────────────────────────────────────────────────────────── */

export interface TicketRef {
  /** What the UI shows: `owner/repo#12` or `#12` or the raw text. */
  label: string;
  /** The GitHub issue, when the reference names the repository. */
  url: string | null;
}

const OWNER_REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})#(\d{1,9})$/;
const GH_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(?:issues|pull)\/(\d{1,9})\/?(?:[#?].*)?$/;

/**
 * Read a ticket reference. `owner/repo#n` and a github.com issue/PR URL get a
 * link (always rebuilt from the parts, never the raw text, so nothing but a
 * github.com issue URL can come out of here); `#n` and anything else are
 * shown as-is without one.
 */
export function parseTicketRef(ticket: string | undefined | null): TicketRef | null {
  const raw = (ticket ?? '').trim();
  if (!raw) return null;
  let m = OWNER_REPO.exec(raw);
  if (m && m[2] !== '.' && m[2] !== '..') {
    return { label: `${m[1]}/${m[2]}#${m[3]}`, url: `https://github.com/${m[1]}/${m[2]}/issues/${m[3]}` };
  }
  m = GH_URL.exec(raw);
  if (m && m[2] !== '.' && m[2] !== '..') {
    return { label: `${m[1]}/${m[2]}#${m[3]}`, url: `https://github.com/${m[1]}/${m[2]}/issues/${m[3]}` };
  }
  return { label: raw, url: null };
}

/* ── Grouping ─────────────────────────────────────────────────────────────── */

export interface TestGroup {
  /** Stable key: `ticket:<label>`, `project:<root>` or `other`. */
  key: string;
  kind: 'ticket' | 'project' | 'other';
  /** Ticket label or project folder name; empty for `other` (the UI names it). */
  label: string;
  ticket: TicketRef | null;
  tests: SavedTest[];
}

/** The last path segment, for either separator. */
export function folderName(root: string): string {
  const parts = root.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || root;
}

/**
 * By ticket when the test has one, else by project, else "other". Groups are
 * ordered by their newest test; tests inside newest first.
 */
export function groupTests(tests: readonly SavedTest[]): TestGroup[] {
  const groups = new Map<string, TestGroup>();
  for (const test of tests) {
    const ticket = parseTicketRef(test.ticket);
    let key: string;
    let group: Omit<TestGroup, 'tests'>;
    if (ticket) {
      key = `ticket:${ticket.label}`;
      group = { key, kind: 'ticket', label: ticket.label, ticket };
    } else if (test.projectRoot) {
      key = `project:${test.projectRoot}`;
      group = { key, kind: 'project', label: folderName(test.projectRoot), ticket: null };
    } else {
      key = 'other';
      group = { key, kind: 'other', label: '', ticket: null };
    }
    const existing = groups.get(key);
    if (existing) existing.tests.push(test);
    else groups.set(key, { ...group, tests: [test] });
  }
  const created = (t: SavedTest) => toMs(t.createdAt) ?? 0;
  const list = [...groups.values()];
  for (const g of list) g.tests.sort((a, b) => created(b) - created(a));
  list.sort((a, b) => {
    if (a.kind === 'other' && b.kind !== 'other') return 1;
    if (b.kind === 'other' && a.kind !== 'other') return -1;
    return created(b.tests[0]) - created(a.tests[0]);
  });
  return list;
}

/** ✅ / ❌ / … for a last result; `null` when the test never ran. */
export function lastRunGlyph(status: SavedTestRunStatus | undefined): string | null {
  switch (status) {
    case 'passed':
      return '✅';
    case 'failed':
      return '❌';
    case 'running':
      return '⏳';
    case 'stopped':
      return '⏹';
    default:
      return null;
  }
}

/* ── One run ──────────────────────────────────────────────────────────────── */

export type StepViewStatus = 'pending' | 'running' | 'passed' | 'failed' | 'paused';

export interface StepView {
  name: string;
  status: StepViewStatus;
  error?: string;
}

export type RunPhase = 'starting' | 'running' | 'paused' | 'passed' | 'failed' | 'stopped';

export interface RunView {
  runId: string;
  testId: string;
  tabId: string | null;
  phase: RunPhase;
  steps: StepView[];
  /**
   * 0-based index into `steps` of the step being run (or held in), `null`
   * before the first step.
   */
  current: number | null;
  /** What the run is doing right now, for the caption under the steps. */
  action: { kind: string; label: string; ok?: boolean } | null;
  error?: string;
  stepMode: boolean;
  /**
   * Pause was asked for but the run has not held yet: Rust pauses before the
   * next action (or step), and says so with a `paused` event.
   */
  pauseRequested: boolean;
  record: TestRecordMode;
  /** The run folder id, once an event named it. */
  reportId?: string;
  finished?: { reportHtml: string; summary: string; video?: string };
  startedAt: number;
  /** An MCP client started it (`test_open_in_astral` with `play`), not ▶. */
  startedBy?: string;
}

export function isRunActive(run: RunView | null | undefined): boolean {
  return !!run && (run.phase === 'starting' || run.phase === 'running' || run.phase === 'paused');
}

/** The view right after `tests_run` answered, every parsed step pending. */
export function startRun(
  started: TestsRunStarted,
  opts: { testId: string; steps: readonly string[]; stepMode: boolean; record: TestRecordMode; now: number },
): RunView {
  return {
    runId: started.runId,
    testId: opts.testId,
    tabId: started.tabId || null,
    phase: 'starting',
    steps: opts.steps.map((name) => ({ name, status: 'pending' })),
    current: null,
    action: null,
    stepMode: opts.stepMode,
    pauseRequested: false,
    record: opts.record,
    startedAt: opts.now,
  };
}

/** A view for a run this window did not start (an agent's `test_run`). */
export function blankRun(runId: string, testId: string, now: number): RunView {
  return {
    runId,
    testId,
    tabId: null,
    phase: 'running',
    steps: [],
    current: null,
    action: null,
    stepMode: false,
    pauseRequested: false,
    record: 'off',
    startedAt: now,
  };
}

/**
 * Fold one `tests:progress` into the run. Returns the same object when the
 * event is not for this run, or arrives after it finished.
 *
 * `stepIndex` is 1-based (Rust's report index): step N is `steps[N - 1]`, and
 * `0` names no step (the run started, or an action outside any step).
 *
 * The parsed step names are best-effort, so the event's index and name win:
 * a step beyond the parsed list is appended, a renamed one is renamed. Any
 * earlier step still marked running was evidently done (events can be
 * coalesced), so it becomes passed.
 *
 * A `paused` event only ever moves a step that has not ended to `paused`: a
 * pause outside any step names the last finished one, which stays as it was.
 */
export function applyProgress(run: RunView, e: TestsProgressEvent): RunView {
  if (e.runId !== run.runId) return run;
  if (!isRunActive(run)) return run;
  const index = Number.isInteger(e.stepIndex) && e.stepIndex >= 1 ? e.stepIndex - 1 : null;
  const steps = run.steps.slice();
  if (index != null) {
    while (steps.length <= index) steps.push({ name: '', status: 'pending' });
    for (let i = 0; i < index; i++) {
      if (steps[i].status === 'running' || steps[i].status === 'paused') steps[i] = { ...steps[i], status: 'passed' };
    }
    const prev = steps[index];
    const ended = prev.status === 'passed' || prev.status === 'failed';
    if (!(e.status === 'paused' && ended)) {
      steps[index] = {
        name: e.stepName || prev.name,
        status: e.status,
        ...(e.error ? { error: e.error } : {}),
      };
    }
  }
  const moved = index != null && index !== run.current;
  const paused = e.status === 'paused';
  return {
    ...run,
    steps,
    current: index ?? run.current,
    phase: paused ? 'paused' : 'running',
    pauseRequested: paused ? false : run.pauseRequested,
    action: e.action ?? (moved ? null : run.action),
    ...(e.reportId ? { reportId: e.reportId } : {}),
    ...(e.error ? { error: e.error } : {}),
  };
}

/** The run after `tests_pause` was accepted: it holds at its next action. */
export function requestPause(run: RunView): RunView {
  if (!isRunActive(run) || run.phase === 'paused') return run;
  return { ...run, pauseRequested: true };
}

/**
 * The run after `tests_resume` (`stepMode: false`) or `tests_step` (`true`)
 * was accepted: running again, and the step it held in (or before) runs.
 */
export function releasePause(run: RunView, stepMode: boolean): RunView {
  if (!isRunActive(run)) return run;
  const steps = run.steps.map((s): StepView => (s.status === 'paused' ? { ...s, status: 'running' } : s));
  return { ...run, steps, phase: 'running', stepMode, pauseRequested: false };
}

/** Fold `tests:finished` into the run. Steps still in flight take the run's outcome. */
export function applyFinished(run: RunView, e: TestsFinishedEvent): RunView {
  if (e.runId !== run.runId) return run;
  const settle = (s: StepView): StepView => {
    if (s.status !== 'running' && s.status !== 'paused') return s;
    if (e.status === 'passed') return { ...s, status: 'passed' };
    if (e.status === 'failed') return { ...s, status: 'failed' };
    return { ...s, status: 'pending' };
  };
  return {
    ...run,
    phase: e.status,
    steps: run.steps.map(settle),
    action: null,
    pauseRequested: false,
    ...(e.reportId ? { reportId: e.reportId } : {}),
    finished: { reportHtml: e.reportHtml ?? '', summary: e.summary ?? '', ...(e.video ? { video: e.video } : {}) },
    ...(e.error ? { error: e.error } : {}),
  };
}

/** Steps done / total, for the progress line. */
export function runProgress(run: RunView): { done: number; total: number; failed: number } {
  let done = 0;
  let failed = 0;
  for (const s of run.steps) {
    if (s.status === 'passed') done++;
    if (s.status === 'failed') {
      done++;
      failed++;
    }
  }
  return { done, total: run.steps.length, failed };
}

/* ── Collections (#36) ────────────────────────────────────────────────────── */

export interface CollectionGroup {
  /** `collection:<root>\n<id>`. */
  key: string;
  projectRoot: string;
  collection: AstralCollection;
  /** The collection's tests that exist, in the config's (run) order. */
  tests: SavedTest[];
  /** Ids the collection lists that are not among the saved tests. */
  missing: string[];
}

export interface CollectionSource {
  projectRoot: string;
  collections: readonly AstralCollection[];
}

/** Same folder, ignoring trailing separators. */
export function sameRoot(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  return a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '');
}

/**
 * Collections first (one group per collection of each project, in the order
 * given; inside, the config's run order), then every test that is in no
 * collection grouped as before (`groupTests`). A test may be in several
 * collections. Collection ids name tests of their own project only.
 */
export function groupByCollection(
  tests: readonly SavedTest[],
  sources: readonly CollectionSource[],
): { collections: CollectionGroup[]; rest: TestGroup[] } {
  const inCollection = new Set<SavedTest>();
  const collections: CollectionGroup[] = [];
  for (const src of sources) {
    const own = tests.filter((t) => sameRoot(t.projectRoot, src.projectRoot));
    for (const c of src.collections) {
      if (!c || typeof c.id !== 'string' || !Array.isArray(c.tests)) continue;
      const found: SavedTest[] = [];
      const missing: string[] = [];
      for (const id of c.tests) {
        const test = own.find((t) => t.id === id);
        if (test) {
          found.push(test);
          inCollection.add(test);
        } else missing.push(id);
      }
      collections.push({ key: `collection:${src.projectRoot}\n${c.id}`, projectRoot: src.projectRoot, collection: c, tests: found, missing });
    }
  }
  return { collections, rest: groupTests(tests.filter((t) => !inCollection.has(t))) };
}

/* ── Protected envs (#36) ─────────────────────────────────────────────────── */

/**
 * The env a run uses: the asked one, else (for one test) the test's own,
 * else the project's default, else the first env — Rust's order.
 */
export function resolveEnv(
  envs: readonly AstralEnv[],
  opts: { asked?: string | null; testEnv?: string | null; defaultEnv?: string | null },
): AstralEnv | null {
  const name = opts.asked || opts.testEnv || opts.defaultEnv || '';
  if (name) return envs.find((e) => e.name === name) ?? null;
  return envs[0] ?? null;
}

/** The host as Rust compares it for protection: lower case, trailing dots stripped. */
function protectedHost(baseUrl: string): string | null {
  try {
    return new URL(baseUrl).hostname.toLowerCase().replace(/\.+$/, '') || null;
  } catch {
    return null;
  }
}

/**
 * Protected as Rust decides (#115): marked so, or on the same host (any
 * scheme, any port) as an env that is. A sibling subdomain is another env.
 */
export function isEnvProtected(env: AstralEnv | null | undefined, envs: readonly AstralEnv[]): boolean {
  if (!env) return false;
  if (env.protected === true) return true;
  const host = protectedHost(env.baseUrl);
  if (!host) return false;
  return envs.some((e) => e.protected === true && protectedHost(e.baseUrl) === host);
}

/** On a protected env only `readOnly` tests may run: is this one blocked there? */
export function isBlockedOn(test: Pick<SavedTest, 'readOnly'>, env: AstralEnv | null | undefined, envs: readonly AstralEnv[]): boolean {
  return isEnvProtected(env, envs) && test.readOnly !== true;
}

/** What a collection run on `env` would do: which tests run and which are skipped. */
export function planCollection(
  group: Pick<CollectionGroup, 'tests'>,
  env: AstralEnv | null | undefined,
  envs: readonly AstralEnv[],
): { run: SavedTest[]; skip: SavedTest[] } {
  const run: SavedTest[] = [];
  const skip: SavedTest[] = [];
  for (const t of group.tests) (isBlockedOn(t, env, envs) ? skip : run).push(t);
  return { run, skip };
}

/* ── Env editor validation (#36) ──────────────────────────────────────────── */

/** Rust's `valid_name`. */
export const ENV_NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;
/** Rust refuses more in `astral_envs_save`. */
export const MAX_ENVS = 50;

export interface EnvDraft {
  name: string;
  baseUrl: string;
  protected: boolean;
}

/** i18n code under `tests.envs.error.*`. */
export type EnvFieldError = 'name_invalid' | 'name_duplicate' | 'url_empty' | 'url_invalid' | 'url_scheme' | 'url_credentials';

export interface EnvValidation {
  ok: boolean;
  rows: Array<{ name?: EnvFieldError; baseUrl?: EnvFieldError }>;
  /** The chosen default is not one of the envs. */
  defaultEnv?: 'default_missing';
  tooMany: boolean;
}

/** One base URL as Rust checks it: http(s), a host, no user or password. */
export function checkBaseUrl(raw: string): EnvFieldError | null {
  const v = raw.trim();
  if (!v) return 'url_empty';
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return 'url_invalid';
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return 'url_scheme';
  if (url.username || url.password) return 'url_credentials';
  return null;
}

/**
 * The editor's inline checks, mirroring Rust's (which stays the authority):
 * names after trimming, duplicates (the later row is flagged), URLs, and the
 * default naming a listed env (`''` = none).
 */
export function validateEnvDrafts(drafts: readonly EnvDraft[], defaultEnv: string): EnvValidation {
  const seen = new Set<string>();
  const rows = drafts.map((d) => {
    const row: { name?: EnvFieldError; baseUrl?: EnvFieldError } = {};
    const name = d.name.trim();
    if (!ENV_NAME_RE.test(name)) row.name = 'name_invalid';
    else if (seen.has(name)) row.name = 'name_duplicate';
    seen.add(name);
    const url = checkBaseUrl(d.baseUrl);
    if (url) row.baseUrl = url;
    return row;
  });
  const def = defaultEnv.trim();
  const defaultBad = def !== '' && !drafts.some((d) => d.name.trim() === def);
  const tooMany = drafts.length > MAX_ENVS;
  const ok = !tooMany && !defaultBad && rows.every((r) => !r.name && !r.baseUrl);
  return { ok, rows, tooMany, ...(defaultBad ? { defaultEnv: 'default_missing' as const } : {}) };
}

/** The editor's rows from a config's envs. */
export function envDraftsOf(envs: readonly AstralEnv[]): EnvDraft[] {
  return envs.map((e) => ({ name: e.name, baseUrl: e.baseUrl, protected: e.protected === true }));
}

/** What `astral_envs_save` gets: trimmed, `protected` only when set. */
export function toEnvEdits(drafts: readonly EnvDraft[]): AstralEnvEdit[] {
  return drafts.map((d) => ({ name: d.name.trim(), baseUrl: d.baseUrl.trim(), ...(d.protected ? { protected: true } : {}) }));
}

/* ── tests:collection (#36) ───────────────────────────────────────────────── */

const COLLECTION_TEST_STATUSES: readonly CollectionTestStatus[] = ['pending', 'running', 'passed', 'failed', 'stopped', 'skipped'];
const COLLECTION_RUN_STATUSES: readonly CollectionRunStatus[] = ['running', 'passed', 'failed', 'stopped', 'skipped'];

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function readCollectionTest(v: unknown): CollectionTestResult | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id) return null;
  if (!(COLLECTION_TEST_STATUSES as readonly unknown[]).includes(o.status)) return null;
  const runId = str(o.runId);
  const replayId = str(o.replayId);
  const reportPath = str(o.reportPath);
  const reason = str(o.reason);
  return {
    id: o.id,
    name: typeof o.name === 'string' && o.name ? o.name : o.id,
    readOnly: o.readOnly === true,
    status: o.status as CollectionTestStatus,
    durationMs: num(o.durationMs),
    ...(runId ? { runId } : {}),
    ...(replayId ? { replayId } : {}),
    ...(reportPath ? { reportPath } : {}),
    ...(reason ? { reason } : {}),
  };
}

/** A `tests:collection` payload, checked; `null` when it is not one. */
export function readCollectionRun(v: unknown): CollectionRun | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.collectionRunId !== 'string' || !o.collectionRunId) return null;
  if (typeof o.collectionId !== 'string' || typeof o.projectRoot !== 'string') return null;
  if (!(COLLECTION_RUN_STATUSES as readonly unknown[]).includes(o.status)) return null;
  if (!Array.isArray(o.perTest)) return null;
  const perTest: CollectionTestResult[] = [];
  for (const p of o.perTest) {
    const r = readCollectionTest(p);
    if (!r) return null;
    perTest.push(r);
  }
  if (typeof o.ts !== 'number' || !Number.isFinite(o.ts)) return null;
  const opt = (k: string) => str(o[k]);
  const endedAt = typeof o.endedAt === 'number' && Number.isFinite(o.endedAt) ? o.endedAt : undefined;
  return {
    version: 1,
    collectionRunId: o.collectionRunId,
    collectionId: o.collectionId,
    name: typeof o.name === 'string' && o.name ? o.name : o.collectionId,
    projectRoot: o.projectRoot,
    protected: o.protected === true,
    status: o.status as CollectionRunStatus,
    current: Math.max(0, Math.trunc(num(o.current))),
    total: num(o.total, perTest.length),
    passed: num(o.passed),
    failed: num(o.failed),
    skipped: num(o.skipped),
    perTest,
    startedAt: num(o.startedAt, o.ts),
    durationMs: num(o.durationMs),
    reportHtml: typeof o.reportHtml === 'string' ? o.reportHtml : '',
    reportJson: typeof o.reportJson === 'string' ? o.reportJson : '',
    ts: o.ts,
    ...(opt('reportId') ? { reportId: opt('reportId') } : {}),
    ...(opt('env') ? { env: opt('env') } : {}),
    ...(opt('baseUrl') ? { baseUrl: opt('baseUrl') } : {}),
    ...(opt('tabId') ? { tabId: opt('tabId') } : {}),
    ...(opt('startedBy') ? { startedBy: opt('startedBy') } : {}),
    ...(endedAt != null ? { endedAt } : {}),
  };
}

/**
 * Fold one `tests:collection` into the runs by id: the newest `ts` wins (an
 * equal one replaces, as it is the later emit), an older or malformed payload
 * changes nothing (the same map comes back).
 */
export function foldCollectionRun(
  runs: ReadonlyMap<string, CollectionRun>,
  payload: unknown,
): ReadonlyMap<string, CollectionRun> {
  const run = readCollectionRun(payload);
  if (!run) return runs;
  const prev = runs.get(run.collectionRunId);
  if (prev && prev.ts > run.ts) return runs;
  const next = new Map(runs);
  next.set(run.collectionRunId, run);
  return next;
}

export function isCollectionRunActive(run: CollectionRun | null | undefined): boolean {
  return !!run && run.status === 'running';
}

/** The test running now, if any. */
export function currentCollectionTest(run: CollectionRun): CollectionTestResult | null {
  if (!isCollectionRunActive(run)) return null;
  const at = run.perTest[run.current];
  if (at && at.status === 'running') return at;
  return run.perTest.find((p) => p.status === 'running') ?? null;
}

/** The newest run of a collection (by start), if this window saw one. */
export function latestCollectionRun(
  runs: Iterable<CollectionRun>,
  projectRoot: string,
  collectionId: string,
): CollectionRun | null {
  let best: CollectionRun | null = null;
  for (const r of runs) {
    if (r.collectionId !== collectionId || !sameRoot(r.projectRoot, projectRoot)) continue;
    if (!best || r.startedAt > best.startedAt || (r.startedAt === best.startedAt && r.ts > best.ts)) best = r;
  }
  return best;
}

/* ── History dots (#36) ───────────────────────────────────────────────────── */

export const HISTORY_DOTS = 5;

export interface HistoryDot {
  status: TestHistoryEntry['status'];
  /** Distinct shapes, so the colour is never the only cue. */
  glyph: string;
  /** A CSS colour (design token). */
  color: string;
  at: number;
  runId: string;
  reportId?: string;
}

const DOT_STYLE: Record<TestHistoryEntry['status'], { glyph: string; color: string }> = {
  passed: { glyph: '●', color: 'var(--green)' },
  failed: { glyph: '✕', color: 'var(--red)' },
  stopped: { glyph: '■', color: 'var(--text-muted)' },
};

/** The last `n` results, newest first, ready to draw; unknown statuses are dropped. */
export function historyDots(entries: readonly TestHistoryEntry[] | undefined, n = HISTORY_DOTS): HistoryDot[] {
  if (!entries) return [];
  const out: HistoryDot[] = [];
  const sorted = entries.slice().sort((a, b) => num(b.at) - num(a.at));
  for (const e of sorted) {
    if (out.length >= n) break;
    const style = DOT_STYLE[e.status];
    if (!style) continue;
    out.push({ status: e.status, ...style, at: num(e.at), runId: e.runId, ...(e.reportId ? { reportId: e.reportId } : {}) });
  }
  return out;
}
