// @vitest-environment jsdom
/**
 * The DevTools drawer's store (#16) against a mocked backend.
 *
 * Pins: opening a drawer calls `devtools_watch({ tabId, on: true })` then the
 * three lists (full, with `limit`), reopening lists only after `lastSeq`;
 * closing calls `devtools_watch({ on: false })`; `devtools:activity` merges
 * live (a pending request re-sent on completion is one row); history across
 * a reload lands in two navigation sections; clear goes to Rust with `what`;
 * a backend without the commands degrades to "unavailable"; performance
 * records (#33) are listed with the rest, merged by record id from events,
 * cleared with `what: 'perf'`, and a backend without `devtools_perf_list`
 * keeps the rest working; a page's history is fetched once per call; the drawer
 * height and "preserve" setting are remembered and survive a broken
 * localStorage.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const store = await import('./devtools-activity');
const dev = await import('./devmcp');
const { sectionsByNav } = await import('../lib/devtools');
const fx = await import('../lib/devtools.fixtures');
import type { DevMcpStatus } from '../lib/commands';

const TAB = fx.DT_TAB;

const status = (enabled = true): DevMcpStatus => ({
  settings: {
    enabled,
    scope: 'shared',
    groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false },
  },
  listening: true,
  platformSupported: true,
  connectCommand: 'x',
  clients: [],
  sharedTabs: [],
});

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

let backend: { requests: unknown[]; entries: unknown[]; navs: unknown[]; netSeq: number; consoleSeq: number; perf?: unknown[] | 'missing'; perfSeq?: number };

beforeEach(() => {
  invoke.mockReset();
  handlers.clear();
  backend = {
    requests: [fx.DOC_1, fx.ORDER_1, fx.PAY_500],
    entries: [fx.LOG_BOOT, fx.TYPE_ERROR_1],
    navs: [fx.NAV_LOAD],
    netSeq: 9,
    consoleSeq: 11,
  };
  invoke.mockImplementation((cmd: string) => {
    switch (cmd) {
      case 'devtools_network_list':
        return Promise.resolve({ requests: backend.requests, lastSeq: backend.netSeq });
      case 'devtools_console_list':
        return Promise.resolve({ entries: backend.entries, lastSeq: backend.consoleSeq });
      case 'devtools_navigations_list':
        return Promise.resolve(backend.navs);
      case 'devtools_perf_list':
        if (backend.perf === 'missing') return Promise.reject('command devtools_perf_list not found');
        return Promise.resolve(backend.perf ? { records: backend.perf, lastSeq: backend.perfSeq ?? 0 } : null);
      case 'devtools_perf_history':
        return Promise.resolve(fx.PERF_HISTORY);
      default:
        return Promise.resolve(null);
    }
  });
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  dev.resetDevMcpForTests();
  dev.applyDevMcpStatus(status(true));
  store.resetDevtoolsActivityForTests();
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
});

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

describe('opening and closing', () => {
  it('watches, then lists everything with a limit', async () => {
    store.toggleDrawer(TAB);
    expect(store.isDrawerOpen(TAB)).toBe(true);
    await settle();
    expect(calls('devtools_watch')).toEqual([['devtools_watch', { tabId: TAB, on: true }]]);
    expect(calls('devtools_network_list')[0][1]).toEqual({ tabId: TAB, limit: store.INITIAL_LIMIT });
    expect(calls('devtools_console_list')[0][1]).toEqual({ tabId: TAB, limit: store.INITIAL_LIMIT });
    expect(calls('devtools_navigations_list')[0][1]).toEqual({ tabId: TAB });
    const s = store.activityOf(TAB);
    expect(s.requests.map((r) => r.id)).toEqual(['r-doc-1', 'r-order-1', 'r-pay-1']);
    expect(s.entries).toHaveLength(2);
    expect(s.netSeq).toBe(9);
    expect(s.consoleSeq).toBe(11);
  });

  it('stops watching on close, and reopening only asks for what came after', async () => {
    store.openDrawer(TAB);
    await settle();
    store.closeDrawer(TAB);
    await settle();
    expect(calls('devtools_watch').at(-1)).toEqual(['devtools_watch', { tabId: TAB, on: false }]);
    // Meanwhile the page reloaded.
    backend = { requests: [fx.DOC_2], entries: [fx.TYPE_ERROR_2], navs: [fx.NAV_LOAD, fx.NAV_RELOAD], netSeq: 21, consoleSeq: 26 };
    store.openDrawer(TAB);
    await settle();
    expect(calls('devtools_network_list').at(-1)![1]).toEqual({ tabId: TAB, sinceSeq: 9 });
    expect(calls('devtools_console_list').at(-1)![1]).toEqual({ tabId: TAB, sinceSeq: 11 });
    expect(calls('devtools_navigations_list').at(-1)![1]).toEqual({ tabId: TAB, sinceSeq: 1 });
    const s = store.activityOf(TAB);
    expect(s.requests.map((r) => r.id)).toEqual(['r-doc-1', 'r-order-1', 'r-pay-1', 'r-doc-2']);
    const sections = sectionsByNav(s.requests, s.navs, (r) => r.startTs);
    expect(sections.map((x) => [x.nav?.kind, x.items.length])).toEqual([
      ['load', 3],
      ['reload', 1],
    ]);
  });

  it('opens and watches with Developer mode off too (the <> button is the only inspector)', async () => {
    dev.applyDevMcpStatus(status(false));
    store.toggleDrawer(TAB);
    expect(store.isDrawerOpen(TAB)).toBe(true);
    expect(store.agentCanReach(TAB)).toBe(false);
    await settle();
    expect(calls('devtools_watch')[0]).toEqual(['devtools_watch', { tabId: TAB, on: true }]);
  });

  it('keeps a refused watch to show, and clears it once a watch succeeds', async () => {
    invoke.mockImplementation((cmd: string) => (cmd === 'devtools_watch' ? Promise.reject('developer mode is off') : Promise.resolve(null)));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.openDrawer(TAB);
    await settle();
    expect(store.watchError(TAB)).toBe('developer mode is off');
    expect(store.activityUnavailable()).toBe(false);
    store.closeDrawer(TAB);
    invoke.mockImplementation(() => Promise.resolve(null));
    store.openDrawer(TAB);
    await settle();
    expect(store.watchError(TAB)).toBeNull();
  });
});

describe('who an MCP hint is for', () => {
  it('only when Developer mode is on and the tab is in the agent scope', () => {
    dev.applyDevMcpStatus(status(false));
    expect(store.agentCanReach(TAB)).toBe(false);
    dev.applyDevMcpStatus(status(true));
    // scope 'shared', tab not shared yet.
    expect(store.agentCanReach(TAB)).toBe(false);
    dev.applyDevMcpStatus({ ...status(true), sharedTabs: [TAB] });
    expect(store.agentCanReach(TAB)).toBe(true);
    dev.applyDevMcpStatus({ ...status(true), settings: { ...status(true).settings, scope: 'browser' } });
    expect(store.agentCanReach(TAB)).toBe(true);
  });
});

describe('live events', () => {
  it('merges devtools:activity and dedupes a request completed later', async () => {
    const stop = store.installDevtoolsActivityBridge();
    await settle();
    const emit = (payload: unknown) => handlers.get('devtools:activity')!({ payload });
    emit({ tabId: TAB, navigations: [fx.NAV_RELOAD], requests: [fx.ORDER_2_PENDING] });
    let s = store.activityOf(TAB);
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0].pending).toBe(true);
    emit({ tabId: TAB, requests: [fx.ORDER_2_DONE], entries: [fx.TYPE_ERROR_2] });
    s = store.activityOf(TAB);
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0].pending).toBe(false);
    expect(s.requests[0].durationMs).toBe(2_480);
    expect(s.netSeq).toBe(25);
    expect(s.consoleSeq).toBe(26);
    expect(s.navs.map((n) => n.kind)).toEqual(['reload']);
    emit({ tabId: '', requests: [fx.DOC_1] });
    emit(null);
    expect(store.activityOf(TAB).requests).toHaveLength(1);
    stop();
  });

  it('late resource timing re-sends a row with the same seq: it replaces the row', () => {
    store.applyActivityEvent({ tabId: TAB, requests: [fx.JS_1] });
    store.applyActivityEvent({ tabId: TAB, requests: [{ ...fx.JS_1, timing: { ttfbMs: 33 } }] });
    const s = store.activityOf(TAB);
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0].timing?.ttfbMs).toBe(33);
  });

  it('a stale pending copy arriving after the completed one does not win', () => {
    store.applyActivityEvent({ tabId: TAB, requests: [fx.ORDER_2_DONE] });
    store.applyActivityEvent({ tabId: TAB, requests: [fx.ORDER_2_PENDING] });
    const s = store.activityOf(TAB);
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0].pending).toBe(false);
    expect(s.requests[0].seq).toBe(25);
  });

  it('a list answer and an event carrying the same request make one row', async () => {
    store.applyActivityEvent({ tabId: TAB, requests: [fx.PAY_500] });
    store.openDrawer(TAB);
    await settle();
    expect(store.activityOf(TAB).requests.filter((r) => r.id === 'r-pay-1')).toHaveLength(1);
  });
});

describe('performance (#33)', () => {
  it('lists records with the rest, then only what came after', async () => {
    backend.perf = [fx.PERF_LOAD];
    backend.perfSeq = 16;
    store.openDrawer(TAB);
    await settle();
    expect(calls('devtools_perf_list')[0][1]).toEqual({ tabId: TAB });
    expect(store.activityOf(TAB).perf.map((r) => r.id)).toEqual(['doc-a']);
    expect(store.activityOf(TAB).perfSeq).toBe(16);
    store.closeDrawer(TAB);
    backend.perf = [fx.PERF_RELOAD];
    backend.perfSeq = 27;
    store.openDrawer(TAB);
    await settle();
    expect(calls('devtools_perf_list').at(-1)![1]).toEqual({ tabId: TAB, sinceSeq: 16 });
    expect(store.activityOf(TAB).perf.map((r) => r.id)).toEqual(['doc-a', 'doc-b']);
  });

  it('merges events by record id, whatever navId the early copy had', () => {
    store.applyActivityEvent({ tabId: TAB, perf: [fx.PERF_LOAD_EARLY] });
    store.applyActivityEvent({ tabId: TAB, perf: [fx.PERF_LOAD] });
    store.applyActivityEvent({ tabId: TAB, perf: [fx.PERF_LOAD_EARLY] });
    const s = store.activityOf(TAB);
    expect(s.perf).toHaveLength(1);
    expect(s.perf[0]).toMatchObject({ navId: 1, phase: 'loaded', seq: 16 });
  });

  it("clears with what: 'perf' and keeps network and console", async () => {
    store.applyActivityEvent({ tabId: TAB, requests: [fx.DOC_1], entries: [fx.LOG_BOOT], perf: [fx.PERF_LOAD] });
    await store.clearActivity(TAB, 'perf');
    expect(calls('devtools_activity_clear')).toEqual([['devtools_activity_clear', { tabId: TAB, what: 'perf' }]]);
    const s = store.activityOf(TAB);
    expect(s.perf).toHaveLength(0);
    expect(s.requests).toHaveLength(1);
    expect(s.entries).toHaveLength(1);
    store.applyActivityEvent({ tabId: TAB, perf: [fx.PERF_LOAD] });
    await store.clearActivity(TAB, 'network');
    expect(store.activityOf(TAB).perf).toHaveLength(1);
    await store.clearActivity(TAB, 'all');
    expect(store.activityOf(TAB).perf).toHaveLength(0);
  });

  it('a backend without devtools_perf_list keeps network and console', async () => {
    backend.perf = 'missing';
    store.openDrawer(TAB);
    await settle();
    expect(store.activityUnavailable()).toBe(false);
    expect(store.activityOf(TAB).requests).toHaveLength(3);
    expect(store.activityOf(TAB).perf).toHaveLength(0);
  });

  it('fetches a page history by page and shares concurrent calls', async () => {
    expect(store.perfHistoryOf(fx.PERF_LOAD.url)).toEqual([]);
    await Promise.all([store.loadPerfHistory(fx.PERF_LOAD.url), store.loadPerfHistory(`${fx.PERF_LOAD.url}?again=1`)]);
    expect(calls('devtools_perf_history')).toEqual([['devtools_perf_history', { url: fx.PERF_LOAD.url, limit: store.PERF_HISTORY_LIMIT }]]);
    expect(store.perfHistoryOf(`${fx.PERF_LOAD.url}#x`)).toHaveLength(3);
  });

  it('forgets a closed tab\'s records', () => {
    store.applyActivityEvent({ tabId: TAB, perf: [fx.PERF_LOAD] });
    store.forgetTab(TAB);
    expect(store.activityOf(TAB).perf).toHaveLength(0);
  });
});

describe('preserve on reload (a view setting)', () => {
  it('defaults on; off shows only the latest navigation without dropping history', () => {
    store.applyActivityEvent({ tabId: TAB, navigations: fx.ALL_NAVS, requests: fx.ALL_REQUESTS });
    expect(store.preserveLog()).toBe(true);
    store.setPreserveLog(false);
    const s = store.activityOf(TAB);
    expect(sectionsByNav(s.requests, s.navs, (r) => r.startTs, store.preserveLog()).map((x) => x.navId)).toEqual([3]);
    expect(s.requests).toHaveLength(fx.ALL_REQUESTS.length);
    expect(localStorage.getItem('astral.devtools.preserveLog')).toBe('false');
  });
});

describe('clear', () => {
  it('clears one list here and asks Rust with `what`', async () => {
    store.applyActivityEvent({ tabId: TAB, navigations: [fx.NAV_LOAD], requests: [fx.DOC_1], entries: [fx.LOG_BOOT] });
    await store.clearActivity(TAB, 'network');
    expect(calls('devtools_activity_clear')).toEqual([['devtools_activity_clear', { tabId: TAB, what: 'network' }]]);
    const s = store.activityOf(TAB);
    expect(s.requests).toHaveLength(0);
    expect(s.entries).toHaveLength(1);
    expect(s.navs).toHaveLength(1);
    await store.clearActivity(TAB, 'all');
    expect(store.activityOf(TAB).navs).toHaveLength(0);
  });

  it('forgets a closed tab', async () => {
    store.openDrawer(TAB);
    await settle();
    store.forgetTab(TAB);
    expect(store.isDrawerOpen(TAB)).toBe(false);
    expect(store.activityOf(TAB).requests).toHaveLength(0);
  });
});

describe('an older backend', () => {
  it('turns unavailable on "command not found" and stops calling', async () => {
    invoke.mockImplementation(() => Promise.reject('command devtools_watch not found'));
    vi.spyOn(console, 'info').mockImplementation(() => {});
    store.openDrawer(TAB);
    await settle();
    expect(store.activityUnavailable()).toBe(true);
    expect(store.isDrawerOpen(TAB)).toBe(true);
    const n = invoke.mock.calls.length;
    await store.loadActivity(TAB);
    expect(invoke.mock.calls.length).toBe(n);
  });
});

describe('drawer height', () => {
  it('is clamped and remembered', () => {
    store.setDrawerHeight(40);
    expect(store.drawerHeight()).toBe(store.DRAWER_MIN_HEIGHT);
    store.setDrawerHeight(333.4);
    expect(store.drawerHeight()).toBe(333);
    expect(localStorage.getItem('astral.devtools.drawerHeight')).toBe('333');
  });

  it('mid-drag values are not written', () => {
    store.setDrawerHeight(300);
    store.setDrawerHeight(420, false);
    expect(store.drawerHeight()).toBe(420);
    expect(localStorage.getItem('astral.devtools.drawerHeight')).toBe('300');
  });

  it('survives a localStorage that throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded');
    });
    expect(() => store.setDrawerHeight(250)).not.toThrow();
    expect(() => store.setPreserveLog(false)).not.toThrow();
    expect(store.drawerHeight()).toBe(250);
  });
});
