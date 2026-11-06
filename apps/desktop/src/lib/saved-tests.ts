/**
 * Pure rules behind the Tests panel (issue #32): grouping the list, reading
 * a ticket reference, and folding `tests:progress` / `tests:finished` into
 * the view of one run. No signals, no IPC — `store/saved-tests.ts` owns those.
 */

import type {
  SavedTest,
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
