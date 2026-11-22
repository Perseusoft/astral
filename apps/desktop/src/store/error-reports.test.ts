import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<[string, any]> = [];
let consent = 'ask';
type R = { id: string; kind: string; occurredAt: string; summary: string };
let list: R[] = [];
let sendOutcome = { sent: 1, failed: 0, remaining: 0, error: null as string | null };
const r = (id: string): R => ({ id, kind: 'crash', occurredAt: '2026-11-18T10:00:00Z', summary: `panic ${id}` });

vi.mock('../lib/platform', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: any) => {
    calls.push([cmd, args]);
    switch (cmd) {
      case 'error_reports_list':
        return [...list];
      case 'error_reports_get_consent':
        return consent;
      case 'error_reports_set_consent':
        consent = args.consent;
        return undefined;
      case 'error_reports_send':
        if (sendOutcome.failed === 0) list = list.filter((x) => !args.ids.includes(x.id));
        return sendOutcome;
      case 'error_reports_dismiss':
        list = list.filter((x) => !args.ids.includes(x.id));
        return args.ids.length;
      case 'error_reports_view':
        return `{"id":"${args.id}"}`;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  }),
}));

const store = await import('./error-reports');

beforeEach(async () => {
  calls.length = 0;
  consent = 'ask';
  list = [r('a1'), r('b2')];
  sendOutcome = { sent: 1, failed: 0, remaining: 0, error: null };
  store.closeReportView();
  store.showNoticeAgain();
  await store.refreshErrorReports();
});

describe('error reports store', () => {
  it('shows the notice only when the choice is ask and a report waits', async () => {
    expect(store.noticeVisible()).toBe(true);
    await store.setConsent('never');
    expect(store.noticeVisible()).toBe(false);
    await store.setConsent('ask');
    list = [];
    await store.refreshErrorReports();
    expect(store.noticeVisible()).toBe(false);
  });

  it('Send names the reports on screen and never one created after the list was fetched', async () => {
    list.push(r('late')); // created in Rust after the list was fetched
    expect(await store.sendPending(false)).toBeNull();
    const sent = calls.find((c) => c[0] === 'error_reports_send')![1];
    expect(sent.ids).toEqual(['a1', 'b2']);
  });

  it('"Always send" switches to auto, then sends the same ids', async () => {
    expect(await store.sendPending(true)).toBeNull();
    expect(consent).toBe('auto');
    expect(calls.find((c) => c[0] === 'error_reports_send')![1].ids).toEqual(['a1', 'b2']);
    expect(store.noticeVisible()).toBe(false);
  });

  it('a failed send keeps the notice visible and returns the error', async () => {
    sendOutcome = { sent: 0, failed: 2, remaining: 2, error: 'the gateway answered 503' };
    expect(await store.sendPending(false)).toBe('the gateway answered 503');
    expect(store.noticeVisible()).toBe(true);
    expect(store.pendingErrorReports()).toHaveLength(2);
  });

  it('"Don\'t send" deletes only the reports on screen and keeps asking later', async () => {
    list.push(r('late'));
    await store.dismissPending();
    expect(calls.find((c) => c[0] === 'error_reports_dismiss')![1].ids).toEqual(['a1', 'b2']);
    expect(consent).toBe('ask');
    expect(store.pendingErrorReports().map((x) => x.id)).toEqual(['late']);
  });

  it('View pages through every waiting report and wraps', async () => {
    await store.viewReport();
    expect(store.errorReportJson()).toBe('{"id":"a1"}');
    await store.viewNext(1);
    expect(store.errorReportJson()).toBe('{"id":"b2"}');
    expect(store.errorReportViewIndex()).toBe(1);
    await store.viewNext(1);
    expect(store.errorReportJson()).toBe('{"id":"a1"}');
    await store.viewNext(-1);
    expect(store.errorReportJson()).toBe('{"id":"b2"}');
    store.closeReportView();
    expect(store.errorReportJson()).toBeNull();
  });

  it('a confirmed send counts as sent only when something was sent', () => {
    expect(store.sendVerdict({ sent: 1, failed: 0, remaining: 0, error: null })).toBe('sent');
    expect(store.sendVerdict({ sent: 0, failed: 0, remaining: 0, error: null })).toBe('gone');
    expect(store.sendVerdict({ sent: 0, failed: 1, remaining: 1, error: 'the gateway answered 503' })).toBe('failed');
  });
});
