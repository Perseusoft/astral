import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<[string, unknown]> = [];
let consent = 'ask';
let list: Array<{ id: string; kind: string; occurredAt: string; summary: string }> = [];

vi.mock('../lib/platform', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: unknown) => {
    calls.push([cmd, args]);
    switch (cmd) {
      case 'error_reports_list':
        return list;
      case 'error_reports_get_consent':
        return consent;
      case 'error_reports_set_consent':
        consent = (args as { consent: string }).consent;
        return undefined;
      case 'error_reports_send':
        list = [];
        return { sent: 1, failed: 0, remaining: 0, error: null };
      case 'error_reports_dismiss':
        list = [];
        return 1;
      case 'error_reports_view':
        return '{"schema":"astral-report/1"}';
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  }),
}));

const store = await import('./error-reports');

beforeEach(() => {
  calls.length = 0;
  consent = 'ask';
  list = [{ id: 'a1', kind: 'crash', occurredAt: '2026-11-18T10:00:00Z', summary: 'panic: boom' }];
});

describe('error reports store', () => {
  it('shows the notice only when the choice is ask and a report waits', async () => {
    await store.refreshErrorReports();
    expect(store.noticeVisible()).toBe(true);
    await store.setConsent('never');
    expect(store.noticeVisible()).toBe(false);
    await store.setConsent('ask');
    list = [];
    await store.refreshErrorReports();
    expect(store.noticeVisible()).toBe(false);
  });

  it('"Always send" switches to auto, then sends', async () => {
    await store.refreshErrorReports();
    expect(await store.sendPending(true)).toBeNull();
    expect(calls.map((c) => c[0])).toEqual(expect.arrayContaining(['error_reports_set_consent', 'error_reports_send']));
    expect(consent).toBe('auto');
    expect(store.noticeVisible()).toBe(false);
  });

  it('"Don\'t send" deletes what waits and keeps asking later', async () => {
    await store.refreshErrorReports();
    await store.dismissPending();
    expect(calls.some((c) => c[0] === 'error_reports_dismiss')).toBe(true);
    expect(consent).toBe('ask');
    expect(store.pendingErrorReports()).toEqual([]);
  });

  it('View shows the exact JSON Rust returned', async () => {
    await store.refreshErrorReports();
    await store.viewReport();
    expect(store.errorReportJson()).toBe('{"schema":"astral-report/1"}');
    store.closeReportView();
    expect(store.errorReportJson()).toBeNull();
  });
});
