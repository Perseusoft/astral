/**
 * Saved-test fixtures and an in-memory backend for the issue #32 contract.
 *
 * Two uses, like `plugin-fixtures.ts`:
 *  - tests drive the Tests panel and the Projects card against it;
 *  - a dev build started with `VITE_ASTRAL_TESTS_FIXTURES=1` swaps it in for
 *    Tauri (`setTestsBackend`), so the UI works before the Rust side lands.
 *    Never in a production build: `App` installs it only under `DEV`.
 *
 * Runs are simulated one step per `advance()` (or per `tickMs` when given).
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
  type TestsProgressEvent,
} from './commands';

const HOUR = 3_600_000;
export const FIXTURE_NOW = Date.UTC(2026, 10, 4, 12, 0, 0);
export const FIXTURE_PROJECT = '/Users/dev/code/devlab';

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

export function fixtureConfig(): AstralProjectConfig {
  return {
    envs: [
      { name: 'local', baseUrl: 'http://localhost:3000' },
      { name: 'staging', baseUrl: 'https://staging.devlab.example' },
    ],
    defaultEnv: 'local',
    credentials: [
      {
        name: 'devlab.demo',
        username: 'demo@devlab.example',
        fields: [
          { field: 'password', source: 'keychain', set: false },
          { field: 'otpSecret', source: 'env', set: true },
        ],
      },
    ],
    warnings: ['.astral/secrets.local.json is not in .gitignore'],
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
  failAt?: number;
  cursor: number;
  paused: boolean;
  stepMode: boolean;
  video: boolean;
  done: boolean;
}

export interface TestsFixtureBackend extends TestsBackend {
  /** Move every active run one step. */
  advance(): void;
  /** Emit `tests:open` as an agent's `test_open_in_astral` would. */
  openTest(testId: string, env?: string): void;
  /** Every `invoke`, in order, with its arguments. */
  calls: Array<{ command: string; args: Record<string, unknown> }>;
  /** The values `astral_secret_set` received. Only tests read this. */
  secretWrites: Array<{ credential: string; field: string; value: string }>;
  dispose(): void;
}

export function createTestsFixtureBackend(opts: { tickMs?: number; now?: () => number } = {}): TestsFixtureBackend {
  const now = opts.now ?? (() => Date.now());
  const scripts = fixtureScripts(FIXTURE_NOW);
  const projects: AstralProject[] = [{ root: FIXTURE_PROJECT, name: 'devlab', hasConfig: true }];
  const configs = new Map<string, AstralProjectConfig>([[FIXTURE_PROJECT, fixtureConfig()]]);
  const history = new Map<string, TestRunBrief[]>([
    ['t-login', [brief('r-old-1', 'Login with the demo account', 'passed', FIXTURE_NOW - HOUR)]],
    ['t-cart', [brief('r-old-2', 'Cart total adds up', 'failed', FIXTURE_NOW - 30 * 60_000)]],
  ]);
  const runs = new Map<string, SimRun>();
  const handlers = new Set<(event: string, payload: unknown) => void>();
  const calls: TestsFixtureBackend['calls'] = [];
  const secretWrites: TestsFixtureBackend['secretWrites'] = [];
  let seq = 0;

  const emit = (event: string, payload: unknown) => handlers.forEach((h) => h(event, payload));
  const progress = (r: SimRun, status: TestsProgressEvent['status'], error?: string) =>
    emit(TESTS_PROGRESS_EVENT, {
      runId: r.runId,
      testId: r.testId,
      stepIndex: r.cursor,
      stepName: r.steps[r.cursor],
      status,
      ...(status === 'running' ? { action: { kind: 'click', label: `click "${r.steps[r.cursor]}"` } } : {}),
      ...(error ? { error } : {}),
    } satisfies TestsProgressEvent);

  function finish(r: SimRun, status: TestsFinishedEvent['status'], error?: string) {
    r.done = true;
    const s = scripts.find((x) => x.test.id === r.testId)!;
    const reportHtml = `/tmp/astral/test-runs/${r.runId}/report.html`;
    s.test.lastRun = { runId: r.runId, status, at: now(), durationMs: 4_000 };
    const list = history.get(r.testId) ?? [];
    if (status !== 'stopped') list.unshift(brief(r.runId, s.test.name, status, now()));
    history.set(r.testId, list);
    emit(TESTS_FINISHED_EVENT, {
      runId: r.runId,
      testId: r.testId,
      status,
      reportHtml,
      summary: `**${s.test.name}**: ${status}`,
      ...(r.video ? { video: `/tmp/astral/test-runs/${r.runId}/run.mp4` } : {}),
      ...(error ? { error } : {}),
    } satisfies TestsFinishedEvent);
  }

  function advanceRun(r: SimRun) {
    if (r.done || r.paused) return;
    if (r.cursor >= 0) {
      if (r.failAt === r.cursor) {
        const error = `Expected total 42.00, got 40.00`;
        progress(r, 'failed', error);
        finish(r, 'failed', error);
        return;
      }
      progress(r, 'passed');
    }
    r.cursor++;
    if (r.cursor >= r.steps.length) {
      finish(r, 'passed');
      return;
    }
    if (r.stepMode) {
      r.paused = true;
      progress(r, 'paused');
    } else {
      progress(r, 'running');
    }
  }

  const timer = opts.tickMs ? setInterval(() => runs.forEach(advanceRun), opts.tickMs) : null;

  const answer = <T,>(value: T): Promise<T> => Promise.resolve(structuredCloneSafe(value));

  async function invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    calls.push({ command, args });
    const runOf = () => {
      const r = runs.get(String(args.runId));
      if (!r) throw new Error(`no run ${String(args.runId)}`);
      return r;
    };
    switch (command) {
      case 'tests_list': {
        let list = scripts.map((s) => s.test);
        if (typeof args.projectRoot === 'string') list = list.filter((t) => t.projectRoot === args.projectRoot);
        if (typeof args.ticket === 'string') list = list.filter((t) => t.ticket === args.ticket);
        return answer(list) as Promise<T>;
      }
      case 'tests_get': {
        const s = scripts.find((x) => x.test.id === args.id);
        if (!s) throw new Error(`no test ${String(args.id)}`);
        const detail: SavedTestDetail = { test: s.test, source: s.source, steps: s.steps, runs: history.get(s.test.id) ?? [] };
        return answer(detail) as Promise<T>;
      }
      case 'tests_run': {
        const s = scripts.find((x) => x.test.id === args.id);
        if (!s) throw new Error(`no test ${String(args.id)}`);
        const runId = `run-${++seq}`;
        runs.set(runId, {
          runId,
          testId: s.test.id,
          steps: s.steps,
          failAt: s.failAt,
          cursor: -1,
          paused: false,
          stepMode: args.stepMode === true,
          video: args.record === 'video',
          done: false,
        });
        return answer({ runId, tabId: `browser-test-${runId}` }) as Promise<T>;
      }
      case 'tests_pause': {
        const r = runOf();
        if (!r.done && !r.paused) {
          r.paused = true;
          if (r.cursor >= 0) progress(r, 'paused');
        }
        return answer(undefined) as Promise<T>;
      }
      case 'tests_resume': {
        const r = runOf();
        if (!r.done && r.paused) {
          r.paused = false;
          r.stepMode = false;
          if (r.cursor >= 0) progress(r, 'running');
        }
        return answer(undefined) as Promise<T>;
      }
      case 'tests_step': {
        const r = runOf();
        if (!r.done && r.paused) {
          r.paused = false;
          r.stepMode = true;
          if (r.cursor >= 0) progress(r, 'running');
        }
        return answer(undefined) as Promise<T>;
      }
      case 'tests_stop': {
        const r = runOf();
        if (!r.done) finish(r, 'stopped');
        return answer(undefined) as Promise<T>;
      }
      case 'tests_open_report':
        return answer(undefined) as Promise<T>;
      case 'astral_projects_list':
        return answer(projects) as Promise<T>;
      case 'astral_projects_add': {
        const root = String(args.root ?? '').trim();
        if (!root.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(root)) throw new Error('The folder must be an absolute path');
        if (!projects.some((p) => p.root === root)) {
          projects.push({ root, name: root.split(/[\\/]/).filter(Boolean).pop() ?? root, hasConfig: false });
        }
        return answer(undefined) as Promise<T>;
      }
      case 'astral_projects_remove': {
        const i = projects.findIndex((p) => p.root === args.root);
        if (i >= 0) projects.splice(i, 1);
        return answer(undefined) as Promise<T>;
      }
      case 'astral_config_get': {
        const cfg = configs.get(String(args.projectRoot)) ?? { envs: [], defaultEnv: '', credentials: [], warnings: [] };
        return answer(cfg) as Promise<T>;
      }
      case 'astral_secret_set':
      case 'astral_secret_clear': {
        const cfg = configs.get(String(args.projectRoot));
        const cred = cfg?.credentials.find((c) => c.name === args.credential);
        const field = cred?.fields.find((f) => f.field === args.field);
        if (!field || field.source !== 'keychain') throw new Error('No such keychain field');
        if (command === 'astral_secret_set') {
          secretWrites.push({ credential: String(args.credential), field: String(args.field), value: String(args.value) });
          field.set = true;
        } else {
          field.set = false;
        }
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
    openTest: (testId, env) => emit(TESTS_OPEN_EVENT, { testId, ...(env ? { env } : {}) }),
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
