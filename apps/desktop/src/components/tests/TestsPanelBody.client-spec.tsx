// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The Tests panel (issue #32), rendered for real against the in-memory
 * backend (`lib/tests-fixtures.ts`) that speaks the `tests_*` contract.
 *
 * What it pins: the list groups by ticket/project with the temporary badge
 * and last result; a test opens with its options; ▶ sends the chosen options
 * and brings the run's browser panel forward; live progress highlights the
 * current step; Pause / Resume / Next step / Stop go to the right commands
 * and show the right buttons (Pause holds at the next action, as Rust does);
 * a finished run offers its report, folder and video by its run folder id;
 * a run refused because Developer mode is off offers Settings › Developer;
 * `tests:open` loads a test **without** running it — unless an agent's
 * `play: true` already started it, which the panel then follows like a ▶ run
 * and labels with the client that started it.
 *
 * Issue #36: collections are grouped first and ▶ as a whole, with a live
 * per-test view, Stop, a summary and reports; a protected env is named as
 * such, asks for an inline confirmation before any run, blocks Play on tests
 * that are not readOnly and lists them as "will be skipped"; the history
 * dots read the selected env; the env editor validates inline and shows
 * Rust's refusal.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.reject('no tauri in this test')) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => {}) }));

const { TestsPanelBody } = await import('./TestsPanelBody');
const store = await import('../../store/saved-tests');
const commands = await import('../../lib/commands');
const fixtures = await import('../../lib/tests-fixtures');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
const devmcp = await import('../../store/devmcp');
const opener = await import('@tauri-apps/plugin-opener');
import type { TestsBackend } from '../../lib/commands';

let dispose: (() => void) | undefined;
let unbridge: (() => void) | undefined;
let host: HTMLDivElement;
let backend: ReturnType<typeof fixtures.createTestsFixtureBackend>;
let spy: ReturnType<typeof vi.fn>;

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector(sel) as T | null;
const qa = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const calls = (cmd: string) => spy.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);
const click = async (sel: string) => {
  const el = q<HTMLButtonElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  el.click();
  await settle();
};
const stepStatuses = () => qa('[data-tests-step]').map((li) => li.dataset.status);
const currentStep = () => qa('[data-tests-step]').findIndex((li) => li.getAttribute('aria-current') === 'step');

beforeEach(async () => {
  setLanguage('en');
  // The Tests panel is a developer feature: it opens only with Developer mode on (#158).
  devmcp.applyDevMcpStatus({
    settings: { enabled: true, scope: 'shared', groups: {} },
    listening: true,
    platformSupported: true,
    connectCommand: 'astral-mcp',
    clients: [],
    sharedTabs: [],
  } as unknown as import('../../lib/commands').DevMcpStatus);
  store.resetSavedTestsForTests();
  dataStore.clear();
  backend = fixtures.createTestsFixtureBackend();
  spy = vi.fn((cmd: string, args?: Record<string, unknown>) => backend.invoke(cmd, args));
  commands.setTestsBackend({ invoke: spy as unknown as TestsBackend['invoke'], listen: backend.listen });
  unbridge = store.installTestsBridge();
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <TestsPanelBody />, host);
  await settle();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  unbridge?.();
  host.remove();
  backend.dispose();
  commands.setTestsBackend(null);
});

async function openTest(id: string) {
  await click(`[data-tests-row="${id}"]`);
  expect(q('[data-tests-detail]')).not.toBeNull();
}

describe('the list', () => {
  it('groups by collection first, then by ticket/project, with the temporary badge and last result', () => {
    expect(qa('[data-tests-collection]').map((g) => g.dataset.testsCollection)).toEqual(['smoke']);
    // Inside a collection: the config's run order.
    expect(qa('[data-tests-collection="smoke"] [data-tests-row]').map((r) => r.dataset.testsRow)).toEqual(['t-smoke', 't-login']);
    expect(q('[data-tests-other-heading]')?.textContent).toBe('Tests in no collection');
    const groups = qa('[data-tests-group]').map((g) => g.dataset.testsGroup);
    expect(groups).toEqual(['ticket:Perseusoft/astral#32']);
    const cart = q('[data-tests-row="t-cart"]')!;
    expect(cart.querySelector('[data-tests-temporary]')?.textContent).toMatch(/Temporary/);
    expect(cart.querySelector('[data-tests-glyph="failed"]')?.getAttribute('aria-label')).toBe('Failed');
    expect(q('[data-tests-row="t-login"] [data-tests-glyph="passed"]')).not.toBeNull();
    expect(q('[data-tests-row="t-smoke"] [data-tests-glyph]')).toBeNull();
  });

  it('opens the ticket in the system browser', async () => {
    await click('[data-tests-group-ticket]');
    expect(opener.openUrl).toHaveBeenCalledWith('https://github.com/Perseusoft/astral/issues/32');
  });
});

describe('a test', () => {
  it('loads with the test and project defaults, and nothing runs', async () => {
    await openTest('t-login');
    expect(q('[data-tests-name]')?.textContent).toBe('Login with the demo account');
    expect(q<HTMLSelectElement>('[data-tests-env]')?.value).toBe('local');
    expect(q<HTMLSelectElement>('[data-tests-record]')?.value).toBe('steps');
    expect(q<HTMLInputElement>('[data-tests-slow-mo]')?.value).toBe('600');
    expect(q<HTMLInputElement>('[data-tests-step-mode]')?.checked).toBe(false);
    expect(qa('[data-tests-history-row]')).toHaveLength(1);
    expect(calls('tests_run')).toHaveLength(0);
  });

  it('Play sends the chosen options and brings the run tab forward', async () => {
    const tab = dataStore.spawnBrowserPanel('https://example.com', { id: 'browser-test-run-1' });
    dataStore.hidePanel(tab);
    dataStore.spawnBrowserPanel('https://example.org');

    await openTest('t-login');
    const env = q<HTMLSelectElement>('[data-tests-env]')!;
    env.value = 'staging';
    env.dispatchEvent(new Event('change'));
    const rec = q<HTMLSelectElement>('[data-tests-record]')!;
    rec.value = 'video';
    rec.dispatchEvent(new Event('change'));
    const slow = q<HTMLInputElement>('[data-tests-slow-mo]')!;
    slow.value = '1200';
    slow.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(q('[data-tests-slow-mo-value]')?.textContent).toBe('1200 ms');

    await click('[data-tests-play]');
    expect(calls('tests_run')).toEqual([
      { id: 't-login', env: 'staging', record: 'video', slowMoMs: 1200, stepMode: false, projectRoot: fixtures.FIXTURE_PROJECT },
    ]);

    const panel = dataStore.panels.find((p) => p.id === tab)!;
    expect(panel.hidden).toBeFalsy();
    expect(panel.zIndex).toBe(Math.max(...dataStore.panels.map((p) => p.zIndex)));

    expect(q<HTMLButtonElement>('[data-tests-play]')?.disabled).toBe(true);
    expect(q('[data-tests-options]')?.hasAttribute('disabled')).toBe(true);
    expect(stepStatuses()).toEqual(['pending', 'pending', 'pending', 'pending', 'pending']);
  });

  it('highlights the live step, pauses, resumes, finishes with evidence', async () => {
    await openTest('t-login');
    const rec = q<HTMLSelectElement>('[data-tests-record]')!;
    rec.value = 'video';
    rec.dispatchEvent(new Event('change'));
    await click('[data-tests-play]');

    backend.advance();
    await settle();
    expect(currentStep()).toBe(0);
    expect(q('[data-tests-action]')?.textContent).toContain('Open the login page');

    backend.advance();
    await settle();
    expect(stepStatuses().slice(0, 2)).toEqual(['passed', 'running']);
    expect(currentStep()).toBe(1);
    expect(q('[data-tests-phase]')?.textContent).toBe('Running · 1/5');
    // Next step only makes sense while paused.
    expect(q<HTMLButtonElement>('[data-tests-next]')?.disabled).toBe(true);

    await click('[data-tests-pause]');
    expect(calls('tests_pause')).toEqual([{ runId: 'run-1' }]);
    // Rust holds before the next action: until its paused event, "Pausing…".
    expect(q('[data-tests-run]')?.dataset.phase).toBe('running');
    expect(q<HTMLButtonElement>('[data-tests-pause]')?.disabled).toBe(true);
    expect(q('[data-tests-pause]')?.textContent).toContain('Pausing');
    backend.advance();
    await settle();
    expect(q('[data-tests-resume]')).not.toBeNull();
    expect(q('[data-tests-pause]')).toBeNull();
    expect(q('[data-tests-run]')?.dataset.phase).toBe('paused');
    // Paused: the backend does not move.
    backend.advance();
    await settle();
    expect(currentStep()).toBe(1);

    await click('[data-tests-resume]');
    expect(calls('tests_resume')).toEqual([{ runId: 'run-1' }]);
    expect(q('[data-tests-pause]')).not.toBeNull();

    for (let i = 0; i < 4; i++) backend.advance();
    await settle();
    expect(q('[data-tests-run]')?.dataset.phase).toBe('passed');
    expect(stepStatuses()).toEqual(['passed', 'passed', 'passed', 'passed', 'passed']);
    expect(currentStep()).toBe(-1);
    expect(q('[data-tests-pause]')).toBeNull();
    expect(q('[data-tests-summary]')?.textContent).toContain('passed');
    expect(q<HTMLButtonElement>('[data-tests-play]')?.disabled).toBe(false);

    await click('[data-tests-report]');
    await click('[data-tests-folder]');
    await click('[data-tests-video]');
    const folder = fixtures.reportIdOf('run-1');
    expect(calls('tests_open_report')).toEqual([
      { runId: folder },
      { runId: folder, reveal: true },
      { runId: folder, video: true },
    ]);
    // The history was re-read and has the new run on top.
    expect(qa('[data-tests-history-row]')[0]?.dataset.testsHistoryRow).toBe(folder);
  });

  it('step by step: each Next step runs exactly one step', async () => {
    await openTest('t-smoke');
    q<HTMLInputElement>('[data-tests-step-mode]')!.click();
    await settle();
    await click('[data-tests-play]');
    expect(calls('tests_run')[0]).toMatchObject({ id: 't-smoke', stepMode: true });

    backend.advance();
    await settle();
    expect(q('[data-tests-run]')?.dataset.phase).toBe('paused');
    expect(stepStatuses()).toEqual(['paused', 'pending']);
    expect(q<HTMLButtonElement>('[data-tests-next]')?.disabled).toBe(false);

    await click('[data-tests-next]');
    expect(calls('tests_step')).toEqual([{ runId: 'run-1' }]);
    expect(stepStatuses()).toEqual(['running', 'pending']);

    backend.advance();
    await settle();
    expect(stepStatuses()).toEqual(['passed', 'paused']);
    expect(currentStep()).toBe(1);
  });

  it('Stop ends the run as stopped', async () => {
    await openTest('t-login');
    await click('[data-tests-play]');
    backend.advance();
    await settle();
    await click('[data-tests-stop]');
    expect(calls('tests_stop')).toEqual([{ runId: 'run-1' }]);
    expect(q('[data-tests-run]')?.dataset.phase).toBe('stopped');
    expect(q('[data-tests-phase]')?.textContent).toBe('Stopped · 0/5');
    expect(q('[data-tests-stop]')).toBeNull();
  });

  it('a failing step shows its error', async () => {
    await openTest('t-cart');
    await click('[data-tests-play]');
    for (let i = 0; i < 5; i++) backend.advance();
    await settle();
    expect(q('[data-tests-run]')?.dataset.phase).toBe('failed');
    expect(stepStatuses()).toEqual(['passed', 'passed', 'passed', 'failed']);
    expect(q('[data-tests-step="3"] [data-tests-step-error]')?.textContent).toContain('Expected total');
    expect(q('[data-tests-video]')).toBeNull();
  });

  it('a stopped run without a report offers nothing to open', async () => {
    await openTest('t-login');
    await click('[data-tests-play]');
    backend.advance();
    await settle();
    store.applyTestsFinished({ runId: 'run-1', testId: 't-login', status: 'stopped', reportHtml: '', summary: '' });
    await settle();
    expect(q('[data-tests-run]')?.dataset.phase).toBe('stopped');
    expect(q('[data-tests-report]')).toBeNull();
    expect(q('[data-tests-no-report]')).not.toBeNull();
  });

  it('Developer mode off: the refusal offers Settings › Developer', async () => {
    const { OPEN_SETTINGS_EVENT } = await import('../../lib/tour-steps');
    const seen: unknown[] = [];
    const onOpen = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    try {
      backend.setDeveloperMode(false);
      await openTest('t-login');
      await click('[data-tests-play]');
      expect(q('[data-tests-action-error]')?.textContent).toContain('Developer mode');
      await click('[data-tests-open-developer]');
      expect(seen).toEqual([{ tab: 'developer' }]);
      // Any other failure has no such button.
      backend.setDeveloperMode(true);
      spy.mockImplementationOnce(() => Promise.reject(new Error('tab limit')));
      await click('[data-tests-play]');
      expect(q('[data-tests-open-developer]')).toBeNull();
    } finally {
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen);
    }
  });

  it('a run that fails to start says why and stays playable', async () => {
    await openTest('t-login');
    spy.mockImplementationOnce(() => Promise.reject(new Error('tab limit')));
    await click('[data-tests-play]');
    expect(q('[data-tests-action-error]')?.textContent).toContain('tab limit');
    expect(q<HTMLButtonElement>('[data-tests-play]')?.disabled).toBe(false);
  });
});

describe('tests:open', () => {
  it('opens the panel with the test loaded and does not run it', async () => {
    dispose?.();
    dispose = undefined;
    store.resetSavedTestsForTests();
    backend.openTest('t-cart', 'local');
    await settle();
    const panel = dataStore.panels.find((p) => p.kind === 'tests');
    expect(panel).toBeTruthy();
    expect(store.savedTests.selectedId()).toBe('t-cart');
    expect(store.savedTests.options().env).toBe('local');
    dispose = render(() => <TestsPanelBody />, host);
    await settle();
    expect(q('[data-tests-name]')?.textContent).toBe('Cart total adds up');
    expect(calls('tests_get')[0]).toEqual({ id: 't-cart', projectRoot: fixtures.FIXTURE_PROJECT });
    expect(calls('tests_run')).toHaveLength(0);
    // A second open reuses the one panel.
    backend.openTest('t-login');
    await settle();
    expect(dataStore.panels.filter((p) => p.kind === 'tests')).toHaveLength(1);
    expect(q('[data-tests-name]')?.textContent).toBe('Login with the demo account');
  });

  it("with an agent's play, follows the run it started as after ▶ and says who started it", async () => {
    const runId = backend.playTest('t-login', 'claude-code', 0);
    await settle();
    expect(dataStore.panels.find((p) => p.kind === 'tests')).toBeTruthy();
    expect(store.savedTests.selectedId()).toBe('t-login');
    // Rust started it: the panel never calls tests_run itself.
    expect(calls('tests_run')).toHaveLength(0);
    const run = store.savedTests.run(runId)!;
    expect(run.startedBy).toBe('claude-code');
    expect(run.tabId).toBe(`browser-test-${runId}`);
    expect(q(`[data-tests-run="${runId}"]`)).not.toBeNull();
    expect(q('[data-tests-started-by]')?.textContent).toBe('Started by claude-code');
    expect(stepStatuses().every((st) => st === 'pending')).toBe(true);
    expect(q<HTMLButtonElement>('[data-tests-play]')?.disabled).toBe(true);

    // Live progress ticks the steps; the user's controls drive the agent's run.
    backend.advance();
    await settle();
    expect(currentStep()).toBe(0);
    expect(q(`[data-tests-run="${runId}"]`)?.dataset.phase).toBe('running');
    await click('[data-tests-pause]');
    expect(calls('tests_pause')).toEqual([{ runId }]);
    backend.advance();
    await settle();
    expect(q(`[data-tests-run="${runId}"]`)?.dataset.phase).toBe('paused');
    await click('[data-tests-resume]');
    for (let i = 0; i < 6; i++) backend.advance();
    await settle();
    expect(q(`[data-tests-run="${runId}"]`)?.dataset.phase).toBe('passed');
    expect(stepStatuses().every((st) => st === 'passed')).toBe(true);
    expect(q('[data-tests-started-by]')?.textContent).toBe('Started by claude-code');
  });

  it('progress that beats tests:open is kept', async () => {
    await openTest('t-login');
    const runId = backend.playTest('t-login', 'cursor', 0);
    backend.advance();
    await settle();
    const run = store.savedTests.run(runId)!;
    expect(run.startedBy).toBe('cursor');
    expect(run.steps.length).toBeGreaterThan(0);
    expect(run.phase).toBe('running');
  });
});

/* ── Issue #36 ─────────────────────────────────────────────────────────────── */

const pickPanelEnv = async (name: string) => {
  const sel = q<HTMLSelectElement>(`[data-tests-panel-env="${fixtures.FIXTURE_PROJECT}"]`)!;
  sel.value = name;
  sel.dispatchEvent(new Event('change'));
  await settle();
};
const colStatuses = () => qa('[data-tests-col-test]').map((li) => `${li.dataset.testsColTest}:${li.dataset.status}`);

describe('envs and history dots', () => {
  it('names protected envs plainly and reads the dots of the selected env', async () => {
    const sel = q<HTMLSelectElement>(`[data-tests-panel-env="${fixtures.FIXTURE_PROJECT}"]`)!;
    expect(sel.value).toBe('local');
    expect([...sel.options].map((o) => o.textContent)).toEqual(['local (default)', '🔒 prod — protected', 'staging']);
    expect(q('[data-tests-env-protected]')).toBeNull();
    const dots = qa('[data-tests-row="t-login"] [data-tests-dot]');
    expect(dots.map((d) => d.dataset.testsDot)).toEqual(['passed', 'failed']);
    expect(dots[0].getAttribute('aria-label')).toMatch(/^Passed, /);
    expect(q('[data-tests-row="t-login"] [data-tests-dots]')?.getAttribute('aria-label')).toBe('Recent runs on local');
    expect(calls('tests_history_recent').at(-1)).toEqual({ projectRoot: fixtures.FIXTURE_PROJECT, env: 'local', perTest: 5 });

    await pickPanelEnv('prod');
    expect(q('[data-tests-env-protected="prod"]')?.textContent).toContain('Protected');
    expect(calls('tests_history_recent').at(-1)).toEqual({ projectRoot: fixtures.FIXTURE_PROJECT, env: 'prod', perTest: 5 });
    expect(qa('[data-tests-row="t-login"] [data-tests-dot]')).toHaveLength(0);
    // Not readOnly on a protected env: listed as skipped; the readOnly one is not.
    expect(q('[data-tests-row="t-login"] [data-tests-will-skip]')).not.toBeNull();
    expect(q('[data-tests-row="t-smoke"] [data-tests-will-skip]')).toBeNull();
  });

  it('the detail shows the dots of its env', async () => {
    await openTest('t-login');
    expect(calls('tests_history').at(-1)).toEqual({ id: 't-login', env: 'local', projectRoot: fixtures.FIXTURE_PROJECT, limit: 10 });
    expect(qa('[data-tests-detail-dots] [data-tests-dot]')).toHaveLength(2);
  });
});

describe('protected env', () => {
  it('blocks Play on a test that is not readOnly, with the reason', async () => {
    await pickPanelEnv('prod');
    await openTest('t-login');
    expect(q<HTMLSelectElement>('[data-tests-env]')?.value).toBe('prod');
    expect(q<HTMLButtonElement>('[data-tests-play]')?.disabled).toBe(true);
    expect(q('[data-tests-blocked]')?.textContent).toContain('prod is protected');
    await click('[data-tests-play]');
    expect(calls('tests_run')).toHaveLength(0);
  });

  it('asks inline before running a readOnly test there, naming the env and its base URL', async () => {
    await openTest('t-smoke');
    const env = q<HTMLSelectElement>('[data-tests-env]')!;
    env.value = 'prod';
    env.dispatchEvent(new Event('change'));
    await settle();
    expect(q('[data-tests-env-protected="prod"]')).not.toBeNull();
    await click('[data-tests-play]');
    expect(calls('tests_run')).toHaveLength(0);
    expect(q('[data-tests-confirm="test"]')?.textContent).toContain('prod');
    expect(q('[data-tests-confirm-url]')?.textContent).toBe('https://devlab.example');
    await click('[data-tests-confirm-cancel]');
    expect(q('[data-tests-confirm]')).toBeNull();
    expect(calls('tests_run')).toHaveLength(0);
    await click('[data-tests-play]');
    await click('[data-tests-confirm-run]');
    expect(calls('tests_run')).toEqual([{ id: 't-smoke', env: 'prod', record: 'off', slowMoMs: 600, stepMode: false, projectRoot: fixtures.FIXTURE_PROJECT }]);
  });
});

describe('collections', () => {
  it('plays the whole collection: live per-test status, live steps, summary and reports', async () => {
    const tab = dataStore.spawnBrowserPanel('https://example.com', { id: 'browser-collection-col-1' });
    dataStore.hidePanel(tab);
    expect(q('[data-tests-collection="smoke"]')?.textContent).toContain('2 tests');

    await click('[data-tests-collection-play="smoke"]');
    expect(calls('tests_collection_run')).toEqual([{ projectRoot: fixtures.FIXTURE_PROJECT, collectionId: 'smoke', env: 'local', record: 'off', slowMoMs: 600 }]);
    expect(q('[data-tests-collection-run="col-1"]')?.dataset.status).toBe('running');
    expect(dataStore.panels.find((p) => p.id === tab)?.hidden).toBeFalsy();
    expect(colStatuses()).toEqual(['t-smoke:running', 't-login:pending']);
    // The current test's live steps, with the run controls of its replay.
    expect(q('[data-tests-run="run-1"]')).not.toBeNull();
    expect(stepStatuses()).toEqual(['pending', 'pending']);

    backend.advance();
    await settle();
    expect(currentStep()).toBe(0);
    await click('[data-tests-pause]');
    expect(calls('tests_pause')).toEqual([{ runId: 'run-1' }]);
    backend.advance();
    await settle();
    await click('[data-tests-resume]');

    for (let i = 0; i < 3; i++) backend.advance();
    await settle();
    expect(colStatuses()).toEqual(['t-smoke:passed', 't-login:running']);
    expect(q('[data-tests-run="run-2"]')).not.toBeNull();

    for (let i = 0; i < 6; i++) backend.advance();
    await settle();
    expect(q('[data-tests-collection-run="col-1"]')?.dataset.status).toBe('passed');
    expect(q('[data-tests-collection-stop]')).toBeNull();
    expect(q('[data-tests-collection-summary]')?.textContent).toContain('2 passed · 0 failed · 0 skipped');

    await click('[data-tests-collection-report]');
    expect(calls('tests_open_collection_report')).toEqual([{ reportId: 'col-report-col-1' }]);
    await click('[data-tests-col-test-report="t-login"]');
    expect(calls('tests_open_report')).toEqual([{ runId: fixtures.reportIdOf('run-2') }]);

    // Back in the list, the collection offers its last run.
    await click('[data-tests-back]');
    expect(q('[data-tests-collection-view="col-1"]')?.textContent).toBe('Last run: passed');
  });

  it('on a protected env: confirms first, lists what is skipped, and skips it', async () => {
    await pickPanelEnv('prod');
    await click('[data-tests-collection-play="smoke"]');
    expect(calls('tests_collection_run')).toHaveLength(0);
    expect(q('[data-tests-confirm="collection"]')?.textContent).toContain('prod');
    expect(q('[data-tests-confirm-runs]')?.textContent).toContain('Home page smoke test');
    expect(q('[data-tests-confirm-skips]')?.textContent).toContain('Login with the demo account');
    await click('[data-tests-confirm-run]');
    expect(calls('tests_collection_run')[0]).toMatchObject({ collectionId: 'smoke', env: 'prod' });
    expect(colStatuses()).toEqual(['t-smoke:running', 't-login:skipped']);
    expect(q('[data-tests-col-test="t-login"] [data-tests-col-test-reason]')?.textContent).toContain('protected');
  });

  it('Stop ends the collection: the running test stops, the rest are skipped', async () => {
    await click('[data-tests-collection-play="smoke"]');
    backend.advance();
    await settle();
    await click('[data-tests-collection-stop]');
    expect(calls('tests_collection_stop')).toEqual([{ collectionRunId: 'col-1' }]);
    expect(q('[data-tests-collection-run="col-1"]')?.dataset.status).toBe('stopped');
    expect(colStatuses()).toEqual(['t-smoke:stopped', 't-login:skipped']);
  });

  it('Developer mode off: the refusal offers Settings › Developer', async () => {
    backend.setDeveloperMode(false);
    await click('[data-tests-collection-play="smoke"]');
    expect(q('[data-tests-collection-error]')?.textContent).toContain('Developer mode');
    expect(q('[data-tests-open-developer]')).not.toBeNull();
  });

  it("an agent's collection_run shows up without being started here", async () => {
    backend.runCollectionAsAgent('smoke', 'claude-code');
    await settle();
    expect(calls('tests_collection_run')).toHaveLength(0);
    expect(q('[data-tests-collection-view="col-1"]')?.textContent).toBe('View live run');
    await click('[data-tests-collection-view="col-1"]');
    expect(q('[data-tests-started-by]')?.textContent).toBe('Started by claude-code');
  });
});

describe('env editor', () => {
  it('validates inline, saves the full list, and shows Rust refusals', async () => {
    await click(`[data-tests-edit-envs="${fixtures.FIXTURE_PROJECT}"]`);
    expect(q('[data-tests-env-editor]')).not.toBeNull();
    expect(qa('[data-tests-env-row]')).toHaveLength(3);

    await click('[data-tests-env-add]');
    const rows = qa('[data-tests-env-row]');
    const last = rows[rows.length - 1];
    const name = last.querySelector<HTMLInputElement>('[data-tests-env-name]')!;
    const url = last.querySelector<HTMLInputElement>('[data-tests-env-url]')!;
    name.value = 'bad name';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    url.value = 'https://user:pw@qa.devlab.example';
    url.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(last.querySelector('[data-tests-env-error="name"]')?.textContent).toContain('1–64');
    expect(last.querySelector('[data-tests-env-error="baseUrl"]')?.textContent).toContain('user or password');
    await click('[data-tests-env-save]');
    expect(calls('astral_envs_save')).toHaveLength(0);

    name.value = 'qa';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    url.value = 'https://qa.devlab.example';
    url.dispatchEvent(new Event('input', { bubbles: true }));
    last.querySelector<HTMLInputElement>('[data-tests-env-protected-toggle]')!.click();
    await settle();
    expect(last.querySelector('[data-tests-env-error]')).toBeNull();

    // Rust's own refusal is shown as it says it.
    spy.mockImplementationOnce(() => Promise.reject(new Error('.astral/config.json is not a JSON object')));
    await click('[data-tests-env-save]');
    expect(q('[data-tests-env-save-error]')?.textContent).toContain('is not a JSON object');

    await click('[data-tests-env-save]');
    expect(calls('astral_envs_save').at(-1)).toEqual({
      projectRoot: fixtures.FIXTURE_PROJECT,
      envs: [
        { name: 'local', baseUrl: 'http://localhost:3000' },
        { name: 'prod', baseUrl: 'https://devlab.example', protected: true },
        { name: 'staging', baseUrl: 'https://staging.devlab.example' },
        { name: 'qa', baseUrl: 'https://qa.devlab.example', protected: true },
      ],
      defaultEnv: 'local',
    });
    expect(q('[data-tests-env-editor]')).toBeNull();
    const sel = q<HTMLSelectElement>(`[data-tests-panel-env="${fixtures.FIXTURE_PROJECT}"]`)!;
    expect([...sel.options].map((o) => o.value)).toEqual(['local', 'prod', 'qa', 'staging']);
  });
});
