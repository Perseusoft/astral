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
 */

import {
  TESTS_FINISHED_EVENT,
  TESTS_OPEN_EVENT,
  TESTS_PROGRESS_EVENT,
  type AstralProject,
  type AstralProjectConfig,
  type SavedTest,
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
      { name: 'local', baseUrl: 'http://localhost:3000', origin: 'http://localhost:3000' },
      { name: 'staging', baseUrl: 'https://staging.devlab.example', origin: 'https://staging.devlab.example' },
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
  const handlers = new Set<(event: string, payload: unknown) => void>();
  const calls: TestsFixtureBackend['calls'] = [];
  const secretWrites: TestsFixtureBackend['secretWrites'] = [];
  let seq = 0;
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
  function startSim(s: FixtureScript, stepMode: boolean, video: boolean): { runId: string; tabId: string } {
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
    });
    return { runId, tabId: `browser-test-${runId}` };
  }

  const timer = opts.tickMs ? setInterval(() => runs.forEach(advanceRun), opts.tickMs) : null;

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
        return answer(startSim(s, args.stepMode === true, args.record === 'video')) as Promise<T>;
      }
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
    advance: () => runs.forEach(advanceRun),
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
