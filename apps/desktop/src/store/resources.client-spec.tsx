// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { Show, createSignal } = await import('solid-js');

/**
 * Resources: one shared watch, ref-counted, and honest numbers.
 *
 * Pins: many consumers → one `resources_watch` and one listener; the last one
 * leaving → exactly one `resources_unwatch` (Rust cannot notice by itself);
 * a shorter interval re-issues the watch; a tab whose process is shared says
 * "shared" and is never shown as its own figure; the view's totals are Rust's
 * `totals`, never a sum of tab figures.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
const unlisten = vi.fn();
const listen = vi.fn(async (_event: string, _handler: unknown) => unlisten);
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: (...args: unknown[]) => (listen as (...a: unknown[]) => unknown)(...args) }));

const res = await import('./resources');
const { ResourceChip } = await import('../components/dev/PanelResourceChrome');
const { ResourcesView } = await import('../components/dev/ResourcesView');
const { dataStore } = await import('./data');
const { setLanguage } = await import('./language');
import type { ResourcesSnapshot } from '../lib/commands';

const MB = 1024 * 1024;

/** Two browser tabs in one WebContent process (480 MB), a third alone (120 MB). */
const SNAP: ResourcesSnapshot = {
  ts: 1,
  totals: { footprintBytes: 900 * MB, cpuPercent: 12.5 },
  processes: [
    { pid: 1, kind: 'ui', name: 'astral', footprintBytes: 200 * MB, residentBytes: 0, cpuPercent: 2, webviews: [] },
    { pid: 2, kind: 'webcontent', name: 'com.apple.WebKit.WebContent', footprintBytes: 480 * MB, residentBytes: 0, cpuPercent: 8, webviews: ['astral-tab-a', 'astral-tab-b'] },
    { pid: 3, kind: 'webcontent', name: 'com.apple.WebKit.WebContent', footprintBytes: 120 * MB, residentBytes: 0, cpuPercent: 2.5, webviews: ['astral-tab-c'] },
    { pid: 4, kind: 'networking', name: 'com.apple.WebKit.Networking', footprintBytes: 100 * MB, residentBytes: 0, cpuPercent: null, webviews: ['astral-tab-a', 'astral-tab-b', 'astral-tab-c', 'main'] },
  ],
  tabs: [
    { label: 'main', tabId: null, kind: 'main', pid: 9, sharedWith: [], footprintBytes: 150 * MB, cpuPercent: 1 },
    { label: 'astral-tab-a', tabId: 'a', kind: 'browser', pid: 2, sharedWith: ['astral-tab-b'], footprintBytes: 480 * MB, cpuPercent: 8 },
    { label: 'astral-tab-b', tabId: 'b', kind: 'browser', pid: 2, sharedWith: ['astral-tab-a'], footprintBytes: 480 * MB, cpuPercent: 8 },
    { label: 'astral-tab-c', tabId: 'c', kind: 'browser', pid: 3, sharedWith: [], footprintBytes: 120 * MB, cpuPercent: 2.5 },
  ],
  platformSupported: true,
  notes: [],
};

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    if (cmd === 'resources_snapshot') return Promise.resolve(SNAP);
    if (cmd === 'resources_watch') return Promise.resolve(1);
    if (cmd === 'resources_unwatch') return Promise.resolve(true);
    return Promise.resolve(null);
  });
  listen.mockClear();
  unlisten.mockClear();
  res.resetResourcesForTests();
  dataStore.clear();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  res.resetResourcesForTests();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('the shared watch', () => {
  it('starts once for many consumers and stops once when the last leaves', async () => {
    const r1 = res.acquireResources(res.CHIP_INTERVAL_MS);
    const r2 = res.acquireResources(res.CHIP_INTERVAL_MS);
    const r3 = res.acquireResources(res.CHIP_INTERVAL_MS);
    await settle();
    expect(calls('resources_watch')).toEqual([['resources_watch', { intervalMs: res.CHIP_INTERVAL_MS }]]);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(listen.mock.calls[0][0]).toBe('resources:update');
    expect(calls('resources_snapshot')).toHaveLength(1);
    expect(res.resourcesSnapshotSignal()).toEqual(SNAP);

    r1();
    r2();
    r2(); // a double release is harmless
    await settle();
    expect(calls('resources_unwatch')).toHaveLength(0);
    r3();
    await settle();
    expect(calls('resources_unwatch')).toHaveLength(1);
    expect(unlisten).toHaveBeenCalledTimes(1);

    const again = res.acquireResources();
    await settle();
    expect(calls('resources_watch')).toHaveLength(2);
    again();
    await settle();
    expect(calls('resources_unwatch')).toHaveLength(2);
  });

  it('a shorter interval re-issues the watch, and leaving puts it back', async () => {
    const chip = res.acquireResources(res.CHIP_INTERVAL_MS);
    await settle();
    const view = res.acquireResources(res.VIEW_INTERVAL_MS);
    await settle();
    expect(calls('resources_watch').map((c) => (c[1] as { intervalMs: number }).intervalMs)).toEqual([res.CHIP_INTERVAL_MS, res.VIEW_INTERVAL_MS]);
    view();
    await settle();
    expect(calls('resources_watch').at(-1)![1]).toEqual({ intervalMs: res.CHIP_INTERVAL_MS });
    expect(calls('resources_unwatch')).toHaveLength(0);
    chip();
    await settle();
    expect(calls('resources_unwatch')).toHaveLength(1);
  });

  it('released before the start finished: the watch is undone', async () => {
    const release = res.acquireResources();
    release();
    await settle();
    expect(calls('resources_unwatch').length).toBeGreaterThanOrEqual(1);
    expect(res.resourcesLeaseCount()).toBe(0);
  });

  it('chips mounted and unmounted drive the lease count', async () => {
    const [show, setShow] = createSignal(true);
    dispose = render(
      () => (
        <Show when={show()}>
          <ResourceChip tabId="a" />
          <ResourceChip tabId="c" />
        </Show>
      ),
      host,
    );
    await settle();
    expect(res.resourcesLeaseCount()).toBe(2);
    expect(calls('resources_watch')).toHaveLength(1);
    setShow(false);
    await settle();
    expect(res.resourcesLeaseCount()).toBe(0);
    expect(calls('resources_unwatch')).toHaveLength(1);
  });
});

describe('what the numbers say', () => {
  it("a shared tab's chip says shared and names the other tab; an unshared one does not", async () => {
    dataStore.spawnBrowserPanel('https://b.test/', { id: 'b' });
    dispose = render(
      () => (
        <>
          <ResourceChip tabId="a" />
          <ResourceChip tabId="c" />
        </>
      ),
      host,
    );
    await settle();
    const a = host.querySelector<HTMLElement>('[data-resource-chip="a"]')!;
    const c = host.querySelector<HTMLElement>('[data-resource-chip="c"]')!;
    expect(a.getAttribute('data-shared')).toBe('true');
    expect(a.querySelector('[data-resource-chip-shared]')!.textContent).toBe('shared');
    expect(a.title).toMatch(/^Shared process/);
    expect(a.title).toContain('not this panel\'s own');
    expect(a.title).toContain(dataStore.panels[0].title);
    expect(c.getAttribute('data-shared')).toBeNull();
    expect(c.title).toMatch(/^This panel's page process uses 120 MB/);
    expect(c.querySelector('[data-resource-chip-value]')!.textContent).toBe('120 MB');
  });

  it("the view's totals are Rust's totals, not a sum of tabs", async () => {
    dispose = render(() => <ResourcesView />, host);
    res.openResourcesView('a');
    await settle();
    const total = document.querySelector('[data-resources-total-memory]')!.textContent;
    // Tabs would sum to 150 + 480 + 480 + 120 = 1230 MB (1.2 GB); Rust says 900 MB.
    expect(total).toBe('900 MB');
    expect(document.querySelector('[data-resources-total-cpu]')!.textContent).toBe('13 %');
    // Each process once; the shared one is marked and highlighted for the focused tab.
    expect(document.querySelectorAll('[data-resources-process]')).toHaveLength(4);
    const shared = document.querySelector<HTMLElement>('[data-resources-process="2"]')!;
    expect(shared.querySelector('[data-resources-shared]')).not.toBeNull();
    expect(shared.getAttribute('data-focused')).toBe('true');
    // Sorted by memory by default; CPU on request.
    const order = () => [...document.querySelectorAll('[data-resources-process]')].map((n) => n.getAttribute('data-resources-process'));
    expect(order()).toEqual(['2', '1', '3', '4']);
    document.querySelector<HTMLElement>('[data-resources-sort="cpu"]')!.click();
    expect(order()).toEqual(['2', '3', '1', '4']);
    expect(document.querySelector('[data-resources-main]')!.textContent).toContain('150 MB');
    res.closeResourcesView();
    await settle();
    expect(calls('resources_unwatch')).toHaveLength(1);
  });

  it('an unsupported platform says so', async () => {
    invoke.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'resources_snapshot' ? { ...SNAP, platformSupported: false, processes: [], tabs: [] } : null),
    );
    dispose = render(() => <ResourcesView />, host);
    res.openResourcesView();
    await settle();
    expect(document.querySelector('[data-resources-unsupported]')!.textContent).toContain('not available on this platform');
  });
});
