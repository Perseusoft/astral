// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The Tests panel's read-only approval (#22): which action a row offers for
 * which flags, the row updating from the returned test, and a cancelled
 * native dialog showing no error.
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
import type { SavedTest, TestsBackend } from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let spy: ReturnType<typeof vi.fn>;
let tests: SavedTest[];

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = (sel: string) => host.querySelector(sel) as HTMLElement | null;
const base = (over: Partial<SavedTest>): SavedTest => ({
  id: 'x',
  slug: 'x',
  name: 'X',
  temporary: false,
  record: 'off',
  credentials: [],
  author: 'human',
  readOnly: false,
  readOnlyDeclared: false,
  readOnlyApproved: false,
  contentHash: 'h',
  createdAt: 1,
  ...over,
});

beforeEach(async () => {
  setLanguage('en');
  store.resetSavedTestsForTests();
  dataStore.clear();
  const backend = fixtures.createTestsFixtureBackend();
  tests = [
    base({ id: 'plain', name: 'Plain' }),
    base({ id: 'claims', name: 'Claims', readOnlyDeclared: true, contentHash: 'seen-1' }),
    base({ id: 'approved', name: 'Approved', readOnly: true, readOnlyDeclared: true, readOnlyApproved: true }),
  ];
  spy = vi.fn((cmd: string, args?: Record<string, unknown>) => {
    if (cmd === 'tests_list') return Promise.resolve(tests);
    if (cmd === 'tests_approve_read_only') return Promise.resolve({ ...tests[1], readOnly: true, readOnlyApproved: true });
    if (cmd === 'tests_revoke_read_only') return Promise.resolve({ ...tests[2], readOnly: false, readOnlyApproved: false });
    return backend.invoke(cmd, args);
  });
  commands.setTestsBackend({ invoke: spy as unknown as TestsBackend['invoke'], listen: backend.listen });
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <TestsPanelBody />, host);
  await settle();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe('read-only approval', () => {
  it('offers the action that matches the flags', () => {
    expect(q('[data-tests-approval="plain"]')).toBeNull();
    expect(q('[data-tests-approve="claims"]')).not.toBeNull();
    expect(q('[data-tests-approved="claims"]')).toBeNull();
    expect(q('[data-tests-approved="approved"]')).not.toBeNull();
    expect(q('[data-tests-revoke="approved"]')).not.toBeNull();
    expect(q('[data-tests-approve="approved"]')).toBeNull();
  });

  it('approving updates the row from the returned test', async () => {
    q('[data-tests-approve="claims"]')!.click();
    await settle();
    expect(spy).toHaveBeenCalledWith('tests_approve_read_only', { id: 'claims', seenHash: 'seen-1' });
    expect(q('[data-tests-approved="claims"]')).not.toBeNull();
    expect(q('[data-tests-approve="claims"]')).toBeNull();
  });

  it('removing the approval goes back to the approve action', async () => {
    q('[data-tests-revoke="approved"]')!.click();
    await settle();
    expect(spy).toHaveBeenCalledWith('tests_revoke_read_only', { id: 'approved' });
    // The mocked reply keeps `readOnlyDeclared` from the fixture row.
    expect(q('[data-tests-approved="approved"]')).toBeNull();
  });

  it('a cancelled dialog shows no error and keeps the row', async () => {
    const orig = spy.getMockImplementation()!;
    spy.mockImplementation((cmd: string, args?: Record<string, unknown>) =>
      cmd === 'tests_approve_read_only' ? Promise.reject('cancelled by the user') : orig(cmd, args),
    );
    q('[data-tests-approve="claims"]')!.click();
    await settle();
    expect(q('[data-tests-approval-error]')).toBeNull();
    expect(q('[data-tests-approve="claims"]')).not.toBeNull();
  });

  it('shows a real failure', async () => {
    const orig = spy.getMockImplementation()!;
    spy.mockImplementation((cmd: string, args?: Record<string, unknown>) =>
      cmd === 'tests_approve_read_only' ? Promise.reject('the config file is not writable') : orig(cmd, args),
    );
    q('[data-tests-approve="claims"]')!.click();
    await settle();
    expect(q('[data-tests-approval-error]')!.textContent).toContain('not writable');
  });

  it('a test that changed since it was opened shows a message and reloads the row', async () => {
    const orig = spy.getMockImplementation()!;
    spy.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'tests_approve_read_only') {
        tests = tests.map((t) => (t.id === 'claims' ? { ...t, contentHash: 'seen-2', name: 'Claims v2' } : t));
        return Promise.reject('the test changed since you opened it: review it again');
      }
      return orig(cmd, args);
    });
    q('[data-tests-approve="claims"]')!.click();
    await settle();
    expect(q('[data-tests-approval-error]')!.textContent).toContain('changed since you opened it');
    expect(host.textContent).toContain('Claims v2');
    expect(q('[data-tests-approve="claims"]')).not.toBeNull();
    // The next click sends the hash of the reloaded row.
    spy.mockClear();
    q('[data-tests-approve="claims"]')!.click();
    await settle();
    expect(spy).toHaveBeenCalledWith('tests_approve_read_only', { id: 'claims', seenHash: 'seen-2' });
  });
});
