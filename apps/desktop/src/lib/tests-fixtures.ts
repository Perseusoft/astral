/**
 * Saved-test fixtures and an in-memory backend for the issue #32 contract.
 *
 * Two uses, like `plugin-fixtures.ts`:
 *  - tests drive the Tests panel and the Projects card against it;
 *  - a dev build started with `VITE_ASTRAL_TESTS_FIXTURES=1` swaps it in for
 *    Tauri (`setTestsBackend`), so the UI works before the Rust side lands.
 *    Never in a production build: `App` installs it only under `DEV`.
 *
 * Runs are simulated one step per `advance()` (or per `tickMs` when given),
 * with Rust's semantics: `stepIndex` is 1-based (`0` = before the first
 * step); `tests_pause` holds at the next action (the next `advance()`), whose
 * `paused` event names the current step; step mode holds before each step.
 * Secrets are write-only here too: `astral_secret_set` records that a field
 * is set and keeps the value only in `secretWrites` for tests to inspect —
 * no command ever returns it.
 *
 * Issue #36: collections (`tests_collection_run` runs the tests in order, one
 * sim run each, emitting `tests:collection` on every change), a protected env
 * (`prod`: only `readOnly` tests run; `tests_run` refuses the others with
 * Rust's message), the run history (`tests_history*`, appended on every
 * finish) and `astral_envs_save` with Rust's checks.
 */

import { checkBaseUrl, ENV_NAME_RE, isEnvProtected } from './saved-tests';
import {
  TESTS_COLLECTION_EVENT,
  TESTS_FINISHED_EVENT,
  TESTS_OPEN_EVENT,
  TESTS_PROGRESS_EVENT,
  type AstralProject,
  type AstralProjectConfig,
  type AstralEnvEdit,
  type CollectionRun,
  type SavedTest,
  type TestHistoryEntry,
  type SavedTestDetail,
  type TestRunBrief,
  type TestsBackend,
  type TestsFinishedEvent,
  type TestsOpenEvent,
  type TestsProgressEvent,
} from './commands';

const HOUR = 3_600_000;
export const FIXTURE_NOW = Date.UTC(2026, 10, 4, 12, 0, 0);
export const FIXTURE_PROJECT = '/Users/dev/code/devlab';
/** A project an MCP client exposes as a root (not removable in Astral). */
export const FIXTURE_MCP_PROJECT = '/Users/dev/code/agent-repo';
/** What Rust answers when Developer mode (scripts, tests) is off. */
export const DEVELOPER_OFF_ERROR = 'tests are off: turn on Developer mode, scripts and tests in Astral → Settings → Developer';

/** The run folder id a replay's report lives in. */
export const reportIdOf = (runId: string): string => `20261104-120000-${runId}`;

interface FixtureScript {
  test: SavedTest;
  steps: string[];
  /** Step index that fails, if any. */
  failAt?: number;
  source: string;
}

function script(name: string, steps: string[]): string {
  return [
    `// ${name}`,
    "export default async function (astral) {",
    ...steps.map((s) => `  await astral.step(${JSON.stringify(s)}, async () => { /* … */ });`),
    '}',
  ].join('\n');
}

export function fixtureScripts(now = FIXTURE_NOW): FixtureScript[] {
  const login = ['Open the login page', 'Fill the email', 'Fill the password', 'Submit', 'See the dashboard'];
  const cart = ['Open the shop', 'Add an item to the cart', 'Open the cart', 'Check the total'];
  const smoke = ['Open the home page', 'Check the title'];
  return [
    {
      test: {
        id: 't-login',
        slug: 'login-demo',
        name: 'Login with the demo account',
        ticket: 'Perseusoft/astral#32',
        projectRoot: FIXTURE_PROJECT,
        temporary: false,
        env: 'local',
        record: 'steps',
        credentials: ['devlab.demo'],
        author: 'agent',
        readOnly: false,
        readOnlyDeclared: false,
        readOnlyApproved: false,
        contentHash: 'hash-t-login-1',
        createdAt: now - 2 * HOUR,
        updatedAt: now - 2 * HOUR,
        path: `${FIXTURE_PROJECT}/.astral/tests/login-demo.astral.js`,
        lastRun: { runId: 'r-old-1', status: 'passed', at: now - HOUR, durationMs: 8_200 },
      },
      steps: login,
      source: script('Login with the demo account', login),
    },
    {
      test: {
        id: 't-cart',
        slug: 'cart-total',
        name: 'Cart total adds up',
        ticket: 'Perseusoft/astral#32',
        projectRoot: FIXTURE_PROJECT,
        temporary: true,
        expiresAt: now + 20 * HOUR,
        env: 'staging',
        record: 'off',
        credentials: [],
        author: 'agent',
        readOnly: false,
        readOnlyDeclared: false,
        readOnlyApproved: false,
        contentHash: 'hash-t-cart-1',
        createdAt: now - HOUR,
        lastRun: { runId: 'r-old-2', status: 'failed', at: now - 30 * 60_000, durationMs: 5_100 },
      },
      steps: cart,
      failAt: 3,
      source: script('Cart total adds up', cart),
    },
    {
      test: {
        id: 't-smoke',
        slug: 'smoke',
        name: 'Home page smoke test',
        projectRoot: FIXTURE_PROJECT,
        temporary: false,
        record: 'off',
        credentials: [],
        author: 'human',
        readOnly: true,
        readOnlyDeclared: true,
        readOnlyApproved: true,
        contentHash: 'hash-t-smoke-1',
        createdAt: now - 48 * HOUR,
      },
      steps: smoke,
      source: script('Home page smoke test', smoke),
    },
  ];
}

export function fixtureConfig(root = FIXTURE_PROJECT): AstralProjectConfig {
  return {
    projectRoot: root,
    project: 'devlab',
    hasConfig: true,
    envs: [
      { name: 'local', baseUrl: 'http://localhost:3000', origin: 'http://localhost:3000', protected: false },
      { name: 'prod', baseUrl: 'https://devlab.example', origin: 'https://devlab.example', protected: true },
      { name: 'staging', baseUrl: 'https://staging.devlab.example', origin: 'https://staging.devlab.example', protected: false },
    ],
    defaultEnv: 'local',
    credentials: [
      {
        name: 'devlab.demo',
        username: 'demo@devlab.example',
        fields: [
          { field: 'password', source: 'keychain', reference: 'devlab.demo.password', set: false },
          { field: 'otpSecret', source: 'env', reference: 'ASTRAL_TEST_DEVLAB_OTP', set: true },
          { field: 'pin', source: 'local', reference: 'devlab.demo.pin', set: false },
        ],
        ready: false,
      },
    ],
    collections: [{ id: 'smoke', name: 'Smoke', tests: ['t-smoke', 't-login'] }],
    secretsLocal: { exists: true, ignored: false },
    warnings: ['.astral/secrets.local.json exists but git does not ignore it: add it to .gitignore'],
  };
}

function projectInfo(root: string, name: string, origin: AstralProject['origin'], cfg: AstralProjectConfig | null): AstralProject {
  return {
    root,
    name,
    origin,
    hasConfig: !!cfg,
    envs: cfg?.envs ?? [],
    ...(cfg?.defaultEnv ? { defaultEnv: cfg.defaultEnv } : {}),
    credentials: cfg?.credentials ?? [],
    collections: cfg?.collections ?? [],
    secretsLocal: cfg?.secretsLocal ?? { exists: false, ignored: false },
    warnings: cfg?.warnings ?? [],
  };
}

function brief(id: string, name: string, status: 'passed' | 'failed', startedAt: number): TestRunBrief {
  return {
    id,
    name,
    status,
    startedAt,
    durationMs: 6_000,
    totals: { steps: 4, passed: status === 'passed' ? 4 : 3, failed: status === 'passed' ? 0 : 1, assertions: 2, assertionsFailed: status === 'passed' ? 0 : 1, screenshots: 4 },
    summary: `**${name}** ${status}`,
    dir: `/tmp/astral/test-runs/${id}`,
    reportHtml: `/tmp/astral/test-runs/${id}/report.html`,
    reportJson: `/tmp/astral/test-runs/${id}/report.json`,
  };
}

interface SimRun {
  runId: string;
  testId: string;
  steps: string[];
  /** 0-based index of the step that fails, if any. */
  failAt?: number;
  /** 1-based index of the step started last; 0 before the first. */
  cursor: number;
  started: boolean;
  /** Holding: at an action (pause) or before a step (step mode). */
  paused: boolean;
  /** `tests_pause` was accepted; the next `advance()` holds. */
  pauseRequested: boolean;
  /** Step mode, holding before step `cursor` (not started yet). */
  heldBefore: boolean;
  stepMode: boolean;
  video: boolean;
  done: boolean;
  env?: string;
  projectRoot?: string;
  /** The collection run it belongs to. */
  collectionRunId?: string;
  startedAt: number;
}

export interface TestsFixtureBackend extends TestsBackend {
  /** Move every active run one step. */
  advance(): void;
  /** Emit `tests:open` as an agent's `test_open_in_astral` would. */
  openTest(testId: string, env?: string): void;
  /**
   * An agent's `test_open_in_astral({play: true})`: start the run as Rust
   * does (no `tests_run` from the UI), then emit `tests:open` naming it.
   * Returns the run id.
   */
  playTest(testId: string, startedBy: string, slowMoMs?: number): string;
  /**
   * An agent's MCP `collection_run`: start it as Rust does (no
   * `tests_collection_run` from the UI). Returns the collection run id.
   */
  runCollectionAsAgent(collectionId: string, startedBy: string, env?: string): string;
  /** Every collection run state emitted, in order. */
  collectionEvents: CollectionRun[];
  /** The script file changed on disk: new `contentHash`, and the approval (if any) is gone. */
  editTest(testId: string): void;
  /** Turn Developer mode (scripts, tests) off/on: off, `tests_run` refuses as Rust does. */
  setDeveloperMode(on: boolean): void;
  /** Every `invoke`, in order, with its arguments. */
  calls: Array<{ command: string; args: Record<string, unknown> }>;
  /** The values `astral_secret_set` received. Only tests read this. */
  secretWrites: Array<{ credential: string; field: string; value: string }>;
  dispose(): void;
}

export function createTestsFixtureBackend(opts: { tickMs?: number; now?: () => number } = {}): TestsFixtureBackend {
  const now = opts.now ?? (() => Date.now());
  const scripts = fixtureScripts(FIXTURE_NOW);
  const configs = new Map<string, AstralProjectConfig>([[FIXTURE_PROJECT, fixtureConfig()]]);
  const userProjects: Array<{ root: string; name: string }> = [{ root: FIXTURE_PROJECT, name: 'devlab' }];
  const listProjects = (): AstralProject[] => [
    ...userProjects.map((p) => projectInfo(p.root, p.name, 'user', configs.get(p.root) ?? null)),
    projectInfo(FIXTURE_MCP_PROJECT, 'agent-repo', 'mcp', null),
  ];
  const history = new Map<string, TestRunBrief[]>([
    ['t-login', [brief('r-old-1', 'Login with the demo account', 'passed', FIXTURE_NOW - HOUR)]],
    ['t-cart', [brief('r-old-2', 'Cart total adds up', 'failed', FIXTURE_NOW - 30 * 60_000)]],
  ]);
  const runs = new Map<string, SimRun>();
  const collectionRuns = new Map<string, CollectionRun>();
  const collectionEvents: CollectionRun[] = [];
  const historyLog: TestHistoryEntry[] = [
    { testId: 't-login', env: 'local', projectRoot: FIXTURE_PROJECT, status: 'passed', runId: 'play-old-1', reportId: 'r-old-1', at: FIXTURE_NOW - HOUR, durationMs: 8_200 },
    { testId: 't-login', env: 'local', projectRoot: FIXTURE_PROJECT, status: 'failed', runId: 'play-old-0', reportId: 'r-old-0', at: FIXTURE_NOW - 3 * HOUR, durationMs: 7_900 },
    { testId: 't-cart', env: 'staging', projectRoot: FIXTURE_PROJECT, status: 'failed', runId: 'play-old-2', reportId: 'r-old-2', at: FIXTURE_NOW - 30 * 60_000, durationMs: 5_100 },
  ];
  const handlers = new Set<(event: string, payload: unknown) => void>();
  const calls: TestsFixtureBackend['calls'] = [];
  const secretWrites: TestsFixtureBackend['secretWrites'] = [];
  let seq = 0;
  let colSeq = 0;
  let developerMode = true;

  const emit = (event: string, payload: unknown) => handlers.forEach((h) => h(event, payload));
  const progress = (r: SimRun, status: TestsProgressEvent['status'], extra: { error?: string; action?: boolean } = {}) =>
    emit(TESTS_PROGRESS_EVENT, {
      runId: r.runId,
      testId: r.testId,
      stepIndex: r.cursor,
      stepName: r.cursor >= 1 ? r.steps[r.cursor - 1] : '',
      status,
      ...(extra.action ? { action: { kind: 'click', label: `click "${r.steps[r.cursor - 1]}"`, ok: true } } : {}),
      ...(extra.error ? { error: extra.error } : {}),
      reportId: reportIdOf(r.runId),
      ts: now(),
    } satisfies TestsProgressEvent);

  function finish(r: SimRun, status: TestsFinishedEvent['status'], error?: string) {
    r.done = true;
    const s = scripts.find((x) => x.test.id === r.testId)!;
    const reportId = reportIdOf(r.runId);
    s.test.lastRun = { runId: reportId, status, at: now(), durationMs: 4_000 };
    historyLog.unshift({
      testId: r.testId,
      ...(r.env ? { env: r.env } : {}),
      ...(r.projectRoot ? { projectRoot: r.projectRoot } : {}),
      status,
      runId: r.runId,
      reportId,
      at: r.startedAt,
      durationMs: 4_000,
      ...(r.collectionRunId ? { collectionRunId: r.collectionRunId } : {}),
    });
    const list = history.get(r.testId) ?? [];
    list.unshift(brief(reportId, s.test.name, status === 'stopped' ? 'failed' : status, now()));
    history.set(r.testId, list);
    emit(TESTS_FINISHED_EVENT, {
      runId: r.runId,
      testId: r.testId,
      status,
      reportHtml: `/tmp/astral/test-runs/${reportId}/report.html`,
      summary: `**${s.test.name}**: ${status}`,
      ...(r.video ? { video: `/tmp/astral/test-runs/${reportId}/recording.mp4` } : {}),
      ...(error ? { error } : {}),
      reportId,
      ts: now(),
    } satisfies TestsFinishedEvent);
    if (r.collectionRunId) collectionTestDone(r.collectionRunId, r, status, reportId);
  }

  /** Start step `cursor + 1`, or hold before it in step mode. */
  function nextStep(r: SimRun) {
    r.cursor++;
    if (r.cursor > r.steps.length) {
      finish(r, 'passed');
      return;
    }
    if (r.stepMode) {
      r.paused = true;
      r.heldBefore = true;
      progress(r, 'paused');
      return;
    }
    progress(r, 'running', { action: true });
  }

  function advanceRun(r: SimRun) {
    if (r.done || r.paused) return;
    if (!r.started) {
      r.started = true;
      progress(r, 'running');
    }
    if (r.pauseRequested) {
      // Holds before the next action, inside the current step.
      r.pauseRequested = false;
      r.paused = true;
      progress(r, 'paused');
      return;
    }
    if (r.cursor >= 1) {
      if (r.failAt === r.cursor - 1) {
        const error = `Expected total 42.00, got 40.00`;
        progress(r, 'failed', { error });
        finish(r, 'failed', error);
        return;
      }
      progress(r, 'passed');
    }
    nextStep(r);
  }

  /** Leave a hold: the held step runs. */
  function release(r: SimRun, stepMode: boolean) {
    r.paused = false;
    r.stepMode = stepMode;
    r.heldBefore = false;
    if (r.cursor >= 1) progress(r, 'running', { action: true });
  }

  /** A run as `tests_run` (or an agent's `play: true`) starts it. */
  function startSim(
    s: FixtureScript,
    stepMode: boolean,
    video: boolean,
    extra: { env?: string; collectionRunId?: string; tabId?: string } = {},
  ): { runId: string; tabId: string } {
    const runId = `run-${++seq}`;
    runs.set(runId, {
      runId,
      testId: s.test.id,
      steps: s.steps,
      failAt: s.failAt,
      cursor: 0,
      started: false,
      paused: false,
      pauseRequested: false,
      heldBefore: false,
      stepMode,
      video,
      done: false,
      ...(extra.env ? { env: extra.env } : {}),
      ...(s.test.projectRoot ? { projectRoot: s.test.projectRoot } : {}),
      ...(extra.collectionRunId ? { collectionRunId: extra.collectionRunId } : {}),
      startedAt: now(),
    });
    return { runId, tabId: extra.tabId ?? `browser-test-${runId}` };
  }

  /* ── Collections ── */

  const emitCollection = (c: CollectionRun) => {
    c.ts = Math.max(c.ts + 1, now());
    c.durationMs = Math.max(0, (c.endedAt ?? now()) - c.startedAt);
    const copy = structuredCloneSafe(c);
    collectionEvents.push(copy);
    emit(TESTS_COLLECTION_EVENT, copy);
  };

  function envOf(root: string, asked: string | undefined, testEnv?: string) {
    const cfg = configs.get(root);
    const envs = cfg?.envs ?? [];
    const name = asked || testEnv || cfg?.defaultEnv || '';
    if (!name) return { env: envs[0] ?? null, envs };
    const env = envs.find((e) => e.name === name);
    if (!env) throw new Error(`no env ${JSON.stringify(name)} in .astral/config.json (envs: ${envs.map((e) => e.name).join(', ')})`);
    return { env, envs };
  }

  const refusal = (testId: string, env: string) =>
    `test ${testId} is not marked readOnly and env ${JSON.stringify(env)} is protected: only tests with "readOnly": true in their header may run on a protected env. Run it on another env, or (if it really changes nothing) save it again with readOnly: true.`;

  function finishCollection(c: CollectionRun, status: CollectionRun['status']) {
    c.status = status;
    c.endedAt = now();
    c.reportId = `col-report-${c.collectionRunId}`;
    c.reportHtml = `/tmp/astral/test-runs/collections/${c.reportId}/report.html`;
    c.reportJson = `/tmp/astral/test-runs/collections/${c.reportId}/report.json`;
    emitCollection(c);
  }

  /** Start the next pending test of the collection, or end it. */
  function nextCollectionTest(c: CollectionRun) {
    const i = c.perTest.findIndex((p) => p.status === 'pending');
    if (i < 0) {
      finishCollection(c, c.failed > 0 ? 'failed' : c.passed > 0 ? 'passed' : 'skipped');
      return;
    }
    const p = c.perTest[i];
    const s = scripts.find((x) => x.test.id === p.id)!;
    c.current = i;
    c.tabId = c.tabId ?? `browser-collection-${c.collectionRunId}`;
    const started = startSim(s, false, false, { env: c.env, collectionRunId: c.collectionRunId, tabId: c.tabId });
    p.status = 'running';
    p.replayId = started.runId;
    emitCollection(c);
  }

  function collectionTestDone(id: string, r: SimRun, status: TestsFinishedEvent['status'], reportId: string) {
    const c = collectionRuns.get(id);
    if (!c) return;
    const p = c.perTest.find((x) => x.replayId === r.runId);
    if (!p) return;
    p.status = status;
    p.runId = reportId;
    p.reportPath = `/tmp/astral/test-runs/${reportId}/report.html`;
    p.durationMs = 4_000;
    if (status === 'passed') c.passed++;
    else if (status === 'failed') c.failed++;
    if (status === 'stopped') {
      for (const q of c.perTest) {
        if (q.status === 'pending') {
          q.status = 'skipped';
          q.reason = 'the collection run was stopped';
          c.skipped++;
        }
      }
      finishCollection(c, 'stopped');
      return;
    }
    nextCollectionTest(c);
  }

  function startCollection(args: Record<string, unknown>, startedBy: string): string {
    if (!developerMode) throw new Error(DEVELOPER_OFF_ERROR);
    const root = String(args.projectRoot ?? '');
    const cfg = configs.get(root);
    if (!cfg) throw new Error(`${root} is not one of Astral's projects`);
    const col = cfg.collections.find((c) => c.id === args.collectionId);
    if (!col) throw new Error(`no collection ${JSON.stringify(args.collectionId)} in .astral/config.json (collections: ${cfg.collections.map((c) => c.id).join(', ')})`);
    const { env, envs } = envOf(root, typeof args.env === 'string' ? args.env : undefined);
    const prot = isEnvProtected(env, envs);
    const perTest: CollectionRun['perTest'] = col.tests.map((id) => {
      const s = scripts.find((x) => x.test.id === id);
      if (!s) throw new Error(`collection ${col.id}: no saved test ${id}`);
      const skip = prot && !s.test.readOnly;
      return {
        id,
        name: s.test.name,
        readOnly: s.test.readOnly,
        status: skip ? 'skipped' : 'pending',
        durationMs: 0,
        ...(skip ? { reason: refusal(id, env!.name) } : {}),
      };
    });
    if (perTest.every((p) => p.status === 'skipped')) {
      throw new Error(`nothing to run: env ${JSON.stringify(env?.name ?? '')} is protected and no test of collection ${col.id} is readOnly`);
    }
    const collectionRunId = `col-${++colSeq}`;
    const c: CollectionRun = {
      version: 1,
      collectionRunId,
      collectionId: col.id,
      name: col.name,
      projectRoot: root,
      ...(env ? { env: env.name, baseUrl: env.baseUrl } : {}),
      protected: prot,
      status: 'running',
      current: 0,
      total: perTest.length,
      passed: 0,
      failed: 0,
      skipped: perTest.filter((p) => p.status === 'skipped').length,
      perTest,
      startedAt: now(),
      durationMs: 0,
      startedBy,
      reportHtml: '',
      reportJson: '',
      ts: 0,
    };
    collectionRuns.set(collectionRunId, c);
    nextCollectionTest(c);
    return collectionRunId;
  }

  function saveEnvs(args: Record<string, unknown>): AstralProjectConfig {
    const root = String(args.projectRoot ?? '');
    if (!userProjects.some((p) => p.root === root)) throw new Error(`${root} is not one of Astral's projects`);
    const edits = (Array.isArray(args.envs) ? args.envs : []) as AstralEnvEdit[];
    if (edits.length > 50) throw new Error('at most 50 envs');
    const cfg = configs.get(root) ?? {
      projectRoot: root,
      hasConfig: true,
      envs: [],
      defaultEnv: '',
      credentials: [],
      collections: [],
      secretsLocal: { exists: false, ignored: false },
      warnings: [],
    };
    const next: AstralProjectConfig['envs'] = [];
    for (const e of edits) {
      const name = String(e.name ?? '').trim();
      if (!ENV_NAME_RE.test(name)) throw new Error(`env name ${JSON.stringify(String(e.name ?? '').slice(0, 64))}: 1-64 letters, digits, . _ -`);
      if (next.some((x) => x.name === name)) throw new Error(`env ${name} is listed twice`);
      const baseUrl = String(e.baseUrl ?? '').trim();
      const bad = checkBaseUrl(baseUrl);
      if (bad === 'url_empty' || bad === 'url_invalid') throw new Error(`envs.${name}.baseUrl is not a URL: relative URL without a base`);
      if (bad === 'url_scheme') throw new Error(`envs.${name}.baseUrl must be an http(s) URL`);
      if (bad === 'url_credentials') throw new Error(`envs.${name}.baseUrl must not carry a user or password`);
      next.push({ name, baseUrl, origin: new URL(baseUrl).origin, protected: e.protected === true });
    }
    next.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    let def = cfg.defaultEnv;
    if (typeof args.defaultEnv === 'string') def = args.defaultEnv;
    if (def && !next.some((e) => e.name === def)) {
      if (typeof args.defaultEnv === 'string') throw new Error(`defaultEnv ${JSON.stringify(def)} is not one of envs (${next.map((e) => e.name).join(', ')})`);
      def = '';
    }
    const saved: AstralProjectConfig = { ...cfg, hasConfig: true, envs: next, defaultEnv: def || (next[0]?.name ?? '') };
    configs.set(root, saved);
    return saved;
  }

  const timer = opts.tickMs ? setInterval(() => [...runs.values()].forEach(advanceRun), opts.tickMs) : null;

  const answer = <T,>(value: T): Promise<T> => Promise.resolve(structuredCloneSafe(value));

  async function invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    calls.push({ command, args });
    const runOf = () => {
      const r = runs.get(String(args.runId));
      if (!r || r.done) throw new Error(`no running test ${String(args.runId)}`);
      return r;
    };
    switch (command) {
      case 'tests_list': {
        let list = scripts.map((s) => s.test);
        if (typeof args.projectRoot === 'string') list = list.filter((t) => t.projectRoot === args.projectRoot);
        if (typeof args.ticket === 'string') list = list.filter((t) => (t.ticket ?? '').includes(String(args.ticket)));
        return answer(list) as Promise<T>;
      }
      case 'tests_approve_read_only':
      case 'tests_revoke_read_only': {
        const s = scripts.find((x) => x.test.id === args.id && (args.projectRoot == null || x.test.projectRoot === args.projectRoot));
        if (!s) throw new Error(`no test ${String(args.id)}`);
        const approve = command === 'tests_approve_read_only';
        if (approve && !s.test.readOnlyDeclared) throw new Error('the test does not declare readOnly');
        if (approve && args.seenHash !== s.test.contentHash) {
          throw new Error('the test changed since you opened it: review it again');
        }
        s.test = { ...s.test, readOnlyApproved: approve, readOnly: approve };
        return answer(s.test) as Promise<T>;
      }
      case 'tests_get': {
        const s = scripts.find((x) => x.test.id === args.id);
        if (!s) throw new Error(`no test ${String(args.id)}`);
        const detail: SavedTestDetail = { test: s.test, source: s.source, steps: s.steps, runs: history.get(s.test.id) ?? [] };
        return answer(detail) as Promise<T>;
      }
      case 'tests_run': {
        if (!developerMode) throw new Error(DEVELOPER_OFF_ERROR);
        const s = scripts.find((x) => x.test.id === args.id);
        if (!s) throw new Error(`no test ${String(args.id)}`);
        let envName: string | undefined;
        if (s.test.projectRoot && configs.has(s.test.projectRoot)) {
          const { env, envs } = envOf(s.test.projectRoot, typeof args.env === 'string' ? args.env : undefined, s.test.env);
          if (env && isEnvProtected(env, envs) && !s.test.readOnly) throw new Error(refusal(s.test.id, env.name));
          envName = env?.name;
        }
        return answer(startSim(s, args.stepMode === true, args.record === 'video', { env: envName })) as Promise<T>;
      }
      case 'tests_collection_run':
        return answer({ collectionRunId: startCollection(args, 'Astral') }) as Promise<T>;
      case 'tests_collection_stop': {
        const c = collectionRuns.get(String(args.collectionRunId));
        if (!c || c.status !== 'running') throw new Error(`no running collection ${String(args.collectionRunId)}`);
        const cur = c.perTest.find((p) => p.status === 'running');
        const r = cur?.replayId ? runs.get(cur.replayId) : undefined;
        if (r && !r.done) finish(r, 'stopped');
        else finishCollection(c, 'stopped');
        return answer(undefined) as Promise<T>;
      }
      case 'tests_open_collection_report': {
        const ok = [...collectionRuns.values()].some((c) => c.reportId === args.reportId);
        if (!ok) throw new Error(`no report for collection run ${String(args.reportId)}`);
        return answer(undefined) as Promise<T>;
      }
      case 'tests_history': {
        const limit = Math.min(200, typeof args.limit === 'number' ? args.limit : 20);
        const list = historyLog
          .filter((h) => h.testId === args.id && (args.env == null || h.env === args.env) && (args.projectRoot == null || h.projectRoot === args.projectRoot))
          .sort((a, b) => b.at - a.at)
          .slice(0, limit);
        return answer(list) as Promise<T>;
      }
      case 'tests_history_recent': {
        const per = Math.min(50, typeof args.perTest === 'number' ? args.perTest : 5);
        const out: Record<string, TestHistoryEntry[]> = {};
        for (const h of historyLog.slice().sort((a, b) => b.at - a.at)) {
          if (args.env != null && h.env !== args.env) continue;
          if (args.projectRoot != null && h.projectRoot !== args.projectRoot) continue;
          const list = (out[h.testId] ??= []);
          if (list.length < per) list.push(h);
        }
        return answer(out) as Promise<T>;
      }
      case 'astral_envs_save':
        return answer(saveEnvs(args)) as Promise<T>;
      case 'tests_pause': {
        const r = runOf();
        if (!r.paused) r.pauseRequested = true;
        return answer(undefined) as Promise<T>;
      }
      case 'tests_resume': {
        const r = runOf();
        if (r.paused) release(r, false);
        else r.stepMode = false;
        r.pauseRequested = false;
        return answer(undefined) as Promise<T>;
      }
      case 'tests_step': {
        const r = runOf();
        if (r.paused) release(r, true);
        else r.stepMode = true;
        return answer(undefined) as Promise<T>;
      }
      case 'tests_stop': {
        const r = runOf();
        finish(r, 'stopped');
        return answer(undefined) as Promise<T>;
      }
      case 'tests_open_report':
        return answer(undefined) as Promise<T>;
      case 'astral_projects_list':
        return answer(listProjects()) as Promise<T>;
      case 'astral_projects_add': {
        const root = String(args.root ?? '').trim();
        if (!root.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(root)) throw new Error(`${JSON.stringify(root.slice(0, 80))} is not an absolute path — paste a path starting with / (e.g. /Users/me/code/my-app)`);
        if (!userProjects.some((p) => p.root === root)) {
          userProjects.push({ root, name: root.split(/[\\/]/).filter(Boolean).pop() ?? root });
        }
        return answer(undefined) as Promise<T>;
      }
      case 'astral_projects_remove': {
        const i = userProjects.findIndex((p) => p.root === args.root);
        if (i >= 0) userProjects.splice(i, 1);
        return answer(undefined) as Promise<T>;
      }
      case 'astral_config_get': {
        const root = String(args.projectRoot);
        if (!userProjects.some((p) => p.root === root) && root !== FIXTURE_MCP_PROJECT) throw new Error(`${root} is not one of Astral's projects`);
        const cfg: AstralProjectConfig = configs.get(root) ?? {
          projectRoot: root,
          hasConfig: false,
          envs: [],
          defaultEnv: '',
          credentials: [],
          collections: [],
          secretsLocal: { exists: false, ignored: false },
          warnings: [],
        };
        return answer(cfg) as Promise<T>;
      }
      case 'astral_secret_set':
      case 'astral_secret_clear': {
        const cfg = configs.get(String(args.projectRoot));
        const cred = cfg?.credentials.find((c) => c.name === args.credential);
        const field = cred?.fields.find((f) => f.field === args.field);
        if (!cfg || !cred || !field) throw new Error(`no credential ${JSON.stringify(args.credential)} in .astral/config.json`);
        if (field.source === 'env') {
          throw new Error(`${field.field} comes from the environment variable ${field.reference ?? ''}: set it before starting Astral`);
        }
        if (field.source === 'local' && command === 'astral_secret_set' && !cfg.secretsLocal.ignored) {
          throw new Error('.astral/secrets.local.json is not ignored by git: add it to .gitignore first');
        }
        if (command === 'astral_secret_set') {
          secretWrites.push({ credential: String(args.credential), field: String(args.field), value: String(args.value) });
          field.set = true;
        } else {
          field.set = false;
        }
        cred.ready = cred.fields.every((f) => f.set === true);
        return answer(undefined) as Promise<T>;
      }
      default:
        throw new Error(`fixture backend: unknown command ${command}`);
    }
  }

  return {
    invoke,
    listen(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    advance: () => [...runs.values()].forEach(advanceRun),
    openTest: (testId, env) => {
      const s = scripts.find((x) => x.test.id === testId);
      emit(TESTS_OPEN_EVENT, {
        testId,
        name: s?.test.name ?? testId,
        ...(env ? { env } : {}),
        ...(s?.test.projectRoot ? { projectRoot: s.test.projectRoot } : {}),
        ts: now(),
      } satisfies TestsOpenEvent);
    },
    playTest: (testId, startedBy, slowMoMs = 600) => {
      const s = scripts.find((x) => x.test.id === testId);
      if (!s) throw new Error(`no test ${testId}`);
      const started = startSim(s, false, false);
      emit(TESTS_OPEN_EVENT, {
        testId,
        name: s.test.name,
        ...(s.test.projectRoot ? { projectRoot: s.test.projectRoot } : {}),
        play: { ...started, slowMoMs, startedBy },
        ts: now(),
      } satisfies TestsOpenEvent);
      return started.runId;
    },
    runCollectionAsAgent: (collectionId, startedBy, env) =>
      startCollection({ projectRoot: FIXTURE_PROJECT, collectionId, ...(env ? { env } : {}) }, startedBy),
    collectionEvents,
    editTest: (testId) => {
      const s = scripts.find((x) => x.test.id === testId);
      if (!s) return;
      s.test = { ...s.test, contentHash: `${s.test.contentHash}-edited`, readOnlyApproved: false, readOnly: false };
    },
    setDeveloperMode: (on) => {
      developerMode = on;
    },
    calls,
    secretWrites,
    dispose() {
      if (timer) clearInterval(timer);
      handlers.clear();
    },
  };
}

/** A deep copy, so the UI can never mutate fixture state through an answer. */
function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
