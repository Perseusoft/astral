// @vitest-environment jsdom
/**
 * `store/saved-tests.ts`, issue #36 half, through the fixture backend
 * (`lib/tests-fixtures.ts`), plus the Tauri wiring of `tests:collection`
 * with `listen` mocked.
 *
 * What it pins: `tests:collection` folds newest-by-ts and ignores junk; a
 * collection on a protected env waits for the confirmation (and names what
 * is skipped); the panel env drives the collection run and the history
 * query; the env editor refuses invalid drafts before IPC, saves the full
 * list, refreshes the config and forgets a picked env that is gone; the
 * reset clears it all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: Handler) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const store = await import('./saved-tests');
const commands = await import('../lib/commands');
const fixtures = await import('../lib/tests-fixtures');
import type { CollectionRun, TestsBackend } from '../lib/commands';

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

let backend: ReturnType<typeof fixtures.createTestsFixtureBackend>;
let spy: ReturnType<typeof vi.fn>;
let unbridge: (() => void) | undefined;
const calls = (cmd: string) => spy.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);
const ROOT = fixtures.FIXTURE_PROJECT;

beforeEach(async () => {
  store.resetSavedTestsForTests();
  backend = fixtures.createTestsFixtureBackend();
  spy = vi.fn((cmd: string, args?: Record<string, unknown>) => backend.invoke(cmd, args));
  commands.setTestsBackend({ invoke: spy as unknown as TestsBackend['invoke'], listen: backend.listen });
  unbridge = store.installTestsBridge();
  await store.refreshTests();
});

afterEach(() => {
  unbridge?.();
  backend.dispose();
  commands.setTestsBackend(null);
});

const payload = (over: Partial<CollectionRun> = {}): CollectionRun => ({
  version: 1,
  collectionRunId: 'col-x',
  collectionId: 'smoke',
  name: 'Smoke',
  projectRoot: ROOT,
  protected: false,
  status: 'running',
  current: 0,
  total: 1,
  passed: 0,
  failed: 0,
  skipped: 0,
  perTest: [{ id: 't-smoke', name: 'Home page smoke test', readOnly: true, status: 'pending', durationMs: 0 }],
  startedAt: 1,
  durationMs: 0,
  reportHtml: '',
  reportJson: '',
  ts: 5,
  ...over,
});

describe('tests:collection', () => {
  it('keeps the newest state per run and ignores malformed payloads', () => {
    store.applyTestsCollection(payload());
    store.applyTestsCollection(payload({ ts: 4, status: 'failed' }));
    store.applyTestsCollection({ collectionRunId: 'col-x' });
    store.applyTestsCollection(null);
    expect(store.savedTests.collectionRun('col-x')?.status).toBe('running');
    store.applyTestsCollection(payload({ ts: 6, status: 'passed' }));
    expect(store.savedTests.latestCollectionRun(ROOT, 'smoke')?.status).toBe('passed');
  });

  it('a running test gets its replay seeded with the parsed steps', async () => {
    store.applyTestsCollection(payload({ perTest: [{ id: 't-smoke', name: 'S', readOnly: true, status: 'running', replayId: 'play-9', durationMs: 0 }], tabId: 'tab-1' }));
    await settle();
    const run = store.savedTests.run('play-9');
    expect(run?.steps.map((s) => s.name)).toEqual(['Open the home page', 'Check the title']);
    expect(run?.tabId).toBe('tab-1');
  });
});

describe('collections and the panel env', () => {
  it('runs on the panel env and reads that env for the dots', async () => {
    expect(store.savedTests.panelEnv(ROOT)?.name).toBe('local');
    store.setPanelEnv(ROOT, 'staging');
    await settle();
    expect(calls('tests_history_recent').at(-1)).toEqual({ projectRoot: ROOT, env: 'staging', perTest: 5 });
    expect(store.savedTests.recentFor({ id: 't-cart', projectRoot: ROOT }).map((h) => h.status)).toEqual(['failed']);
    const id = await store.requestPlayCollection(ROOT, 'smoke');
    expect(id).toBe('col-1');
    expect(calls('tests_collection_run')).toEqual([{ projectRoot: ROOT, collectionId: 'smoke', env: 'staging', record: 'off', slowMoMs: 600 }]);
    expect(store.savedTests.openCollectionId()).toBe('col-1');
  });

  it('on a protected env waits for the confirmation, naming what is skipped', async () => {
    store.setPanelEnv(ROOT, 'prod');
    expect(store.savedTests.isPanelEnvProtected(ROOT)).toBe(true);
    expect(await store.requestPlayCollection(ROOT, 'smoke')).toBeNull();
    expect(calls('tests_collection_run')).toHaveLength(0);
    const p = store.savedTests.pendingConfirm();
    expect(p).toMatchObject({ kind: 'collection', env: { name: 'prod' }, run: ['Home page smoke test'], skip: ['Login with the demo account'] });
    store.cancelPending();
    expect(store.savedTests.pendingConfirm()).toBeNull();
    await store.requestPlayCollection(ROOT, 'smoke');
    await store.confirmPending();
    expect(calls('tests_collection_run')[0]).toMatchObject({ env: 'prod' });
    const run = store.savedTests.collectionRun('col-1')!;
    expect(run.protected).toBe(true);
    expect(run.perTest.map((x) => x.status)).toEqual(['running', 'skipped']);
  });

  it('a single test on a protected env: blocked unless readOnly, confirmed if it is', async () => {
    store.setPanelEnv(ROOT, 'prod');
    await store.selectTest('t-login');
    expect(store.savedTests.selectedBlocked()).toBe(true);
    expect(await store.requestPlaySelected()).toBeNull();
    expect(store.savedTests.pendingConfirm()).toBeNull();
    await store.selectTest('t-smoke');
    expect(store.savedTests.selectedBlocked()).toBe(false);
    await store.requestPlaySelected();
    expect(store.savedTests.pendingConfirm()).toMatchObject({ kind: 'test', testId: 't-smoke' });
    expect(calls('tests_run')).toHaveLength(0);
    await store.confirmPending();
    expect(calls('tests_run')[0]).toMatchObject({ id: 't-smoke', env: 'prod' });
  });
});

describe('env editor', () => {
  it('refuses invalid drafts before IPC, saves the full list, forgets a gone env', async () => {
    store.setPanelEnv(ROOT, 'staging');
    expect(await store.saveEnvs(ROOT, [{ name: 'bad name', baseUrl: 'https://a.example', protected: false }], '')).toBe(false);
    expect(calls('astral_envs_save')).toHaveLength(0);
    expect(store.savedTests.envSaveError()).toBe('Fix the marked fields first.');

    const ok = await store.saveEnvs(
      ROOT,
      [
        { name: 'local', baseUrl: 'http://localhost:3000', protected: false },
        { name: 'prod', baseUrl: ' https://devlab.example ', protected: true },
      ],
      'local',
    );
    expect(ok).toBe(true);
    expect(calls('astral_envs_save')).toEqual([
      {
        projectRoot: ROOT,
        envs: [
          { name: 'local', baseUrl: 'http://localhost:3000' },
          { name: 'prod', baseUrl: 'https://devlab.example', protected: true },
        ],
        defaultEnv: 'local',
      },
    ]);
    expect(store.savedTests.configFor(ROOT)?.envs.map((e) => e.name)).toEqual(['local', 'prod']);
    expect(store.savedTests.panelEnvName(ROOT)).toBe('');
    expect(store.savedTests.panelEnv(ROOT)?.name).toBe('local');
  });

  it("shows Rust's refusal", async () => {
    spy.mockImplementationOnce(() => Promise.reject(new Error('env local is listed twice')));
    expect(await store.saveEnvs(ROOT, [{ name: 'local', baseUrl: 'http://x.example', protected: false }], '')).toBe(false);
    expect(store.savedTests.envSaveError()).toContain('env local is listed twice');
  });
});

describe('the bridge and the reset', () => {
  it('the Tauri path listens to tests:collection too', async () => {
    unbridge?.();
    commands.setTestsBackend(null);
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const stop = store.installTestsBridge();
    await settle();
    try {
      expect([...handlers.keys()]).toContain(commands.TESTS_COLLECTION_EVENT);
      handlers.get(commands.TESTS_COLLECTION_EVENT)?.({ payload: payload({ collectionRunId: 'col-t' }) });
      expect(store.savedTests.collectionRun('col-t')).not.toBeNull();
    } finally {
      stop();
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it('reset clears the #36 state', async () => {
    store.applyTestsCollection(payload());
    store.setPanelEnv(ROOT, 'prod');
    await store.requestPlayCollection(ROOT, 'smoke');
    store.resetSavedTestsForTests();
    expect(store.savedTests.collectionRuns()).toEqual([]);
    expect(store.savedTests.panelEnvName(ROOT)).toBe('');
    expect(store.savedTests.pendingConfirm()).toBeNull();
    expect(store.savedTests.configs()).toEqual([]);
  });
});

describe('read-only approval rows', () => {
  it('replaces only the row of the same id in the same project', async () => {
    const mk = (root: string, over: Record<string, unknown> = {}) => ({
      id: 'dup', slug: 'dup', name: 'Dup', projectRoot: root, temporary: false, record: 'off', credentials: [],
      author: 'human', readOnly: false, readOnlyDeclared: true, readOnlyApproved: false, contentHash: 'h1', createdAt: 1, ...over,
    });
    const rows = [mk('/p/a'), mk('/p/b')];
    spy.mockImplementation(async (cmd: string) => {
      if (cmd === 'tests_list') return rows;
      if (cmd === 'tests_approve_read_only') return mk('/p/a', { readOnly: true, readOnlyApproved: true });
      return backend.invoke(cmd);
    });
    await store.refreshTests();
    const dup = () => store.savedTests.list().filter((t) => t.id === 'dup');
    await store.setReadOnlyApproval(dup()[0], true);
    expect(dup().map((t) => [t.projectRoot, t.readOnlyApproved])).toEqual([['/p/a', true], ['/p/b', false]]);
    expect(calls('tests_approve_read_only')[0]).toEqual({ id: 'dup', projectRoot: '/p/a', seenHash: 'h1' });
  });
});
