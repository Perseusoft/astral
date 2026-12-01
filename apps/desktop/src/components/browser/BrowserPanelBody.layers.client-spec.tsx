// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * #166: where the platform masks native webviews, a browser panel covered by
 * another panel or a popup is not hidden; the canvas sends its order and holes.
 * Run with: npx vitest run --config apps/desktop/vitest.solid.config.ts
 * Not proven here: what Rust does with the payload (examples/agent_tools_e2e.rs).
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const { dataStore } = await import('../../store/data');
const { nativeOcclusion } = await import('../../store/native-occlusion');
const { nativeLayers } = await import('../../store/native-layers');
const { occlusionLog } = await import('../../store/occlusion-log');

type Box = { left: number; top: number; width: number; height: number };
const boxes = new WeakMap<Element, Box>();
const DEFAULT: Box = { left: 0, top: 100, width: 400, height: 300 };
const domRect = (b: Box): DOMRect => {
  const r = { ...b, x: b.left, y: b.top, right: b.left + b.width, bottom: b.top + b.height };
  return { ...r, toJSON: () => r } as unknown as DOMRect;
};

let frames: FrameRequestCallback[] = [];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) {
    const batch = frames;
    frames = [];
    for (const cb of batch) cb(0);
    await new Promise((r) => setTimeout(r, 0));
  }
};

const originals = { raf: globalThis.requestAnimationFrame, rect: Element.prototype.getBoundingClientRect };
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  occlusionLog.resetForTests();
  nativeOcclusion.resetForTests();
  nativeLayers.resetForTests();
  dataStore.clear();
  frames = [];
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => (frames.push(cb), frames.length)) as typeof requestAnimationFrame;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return domRect(boxes.get(this) ?? DEFAULT);
  };
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  nativeLayers.resetForTests();
  document.body.innerHTML = '';
  globalThis.requestAnimationFrame = originals.raf;
  Element.prototype.getBoundingClientRect = originals.rect;
});

function mountWithSibling(): { id: string; other: string } {
  const id = dataStore.spawnBrowserPanel('https://example.test/');
  const other = dataStore.spawnBrowserPanel('https://other.test/');
  const own = document.createElement('div');
  own.setAttribute('data-panel-id', id);
  document.body.appendChild(own);
  boxes.set(own, { left: 0, top: 60, width: 400, height: 340 });
  const el = document.createElement('div');
  el.setAttribute('data-panel-id', other);
  document.body.appendChild(el);
  boxes.set(el, { left: 100, top: 150, width: 100, height: 100 });
  dispose = render(() => <BrowserPanelBody panelId={id} initialUrl="https://example.test/" minimized={false} onResizeStart={() => {}} />, host);
  return { id, other };
}

const syncs = () => invoke.mock.calls.filter((c) => c[0] === 'browser_layer_sync').map((c) => c[1] as { order: string[]; masks: Record<string, unknown[]> });

describe('BrowserPanelBody with live layers (#166)', () => {
  it('keeps a panel covered by a sibling on screen and masks it instead', async () => {
    nativeLayers.setMasksForTests(true);
    const { id } = mountWithSibling();
    await settle();
    expect(occlusionLog.reasonOf(id)).toBeNull();
    expect(invoke.mock.calls.some((c) => c[0] === 'browser_tab_hide')).toBe(false);
    const last = syncs().at(-1);
    expect(last?.order).toEqual([id]);
    expect(last?.masks[id]).toEqual([{ x: 100, y: 150, w: 100, h: 100 }]);
  });

  it('cuts an open popup out instead of parking the webview', async () => {
    nativeLayers.setMasksForTests(true);
    const id = dataStore.spawnBrowserPanel('https://example.test/');
    const own = document.createElement('div');
    own.setAttribute('data-panel-id', id);
    document.body.appendChild(own);
    dispose = render(() => <BrowserPanelBody panelId={id} initialUrl="https://example.test/" minimized={false} onResizeStart={() => {}} />, host);
    await settle();
    nativeOcclusion.coverPopup('menu', { x: 10, y: 120, w: 50, h: 50 });
    await settle();
    expect(occlusionLog.reasonOf(id)).toBeNull();
    expect(syncs().at(-1)?.masks[id]).toEqual([{ x: 10, y: 120, w: 50, h: 50 }]);
  });

  it('sends nothing more when nothing changed', async () => {
    nativeLayers.setMasksForTests(true);
    mountWithSibling();
    await settle();
    const n = syncs().length;
    nativeLayers.flushForTests();
    expect(syncs().length).toBe(n);
  });

  it('is idle when nothing moves: no layer sync, no queued frame and no timer over ten seconds', async () => {
    nativeLayers.setMasksForTests(true);
    mountWithSibling();
    await settle();
    await new Promise((r) => setTimeout(r, 300)); // the trailing sync (250 ms) has run
    await settle();
    invoke.mockClear();
    frames = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
    expect(frames.length).toBe(0);
    expect(invoke.mock.calls.length).toBe(0);
  });

  it('never has two layer syncs in flight: a change made meanwhile is sent, newest state only, after the answer', async () => {
    nativeLayers.setMasksForTests(true);
    const id = dataStore.spawnBrowserPanel('https://example.test/');
    const own = document.createElement('div');
    own.setAttribute('data-panel-id', id);
    document.body.appendChild(own);
    // Hold every layer sync until the test releases it.
    const releases: (() => void)[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    invoke.mockImplementation((cmd: string) => {
      if (cmd !== 'browser_layer_sync') return Promise.resolve(null);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<void>((resolve) => releases.push(() => { inFlight--; resolve(); }));
    });
    dispose = render(() => <BrowserPanelBody panelId={id} initialUrl="https://example.test/" minimized={false} onResizeStart={() => {}} />, host);
    await settle();
    expect(syncs().length).toBe(1);
    // Two changes while the first is unanswered: nothing is sent yet.
    nativeOcclusion.coverPopup('menu', { x: 10, y: 120, w: 50, h: 50 });
    await settle();
    nativeOcclusion.coverPopup('menu', { x: 20, y: 130, w: 60, h: 60 });
    await settle();
    expect(syncs().length).toBe(1);
    expect(maxInFlight).toBe(1);
    releases.shift()?.();
    await settle();
    // One follow-up, carrying the newest popup rect (the intermediate one is skipped).
    expect(syncs().length).toBe(2);
    expect(syncs()[1].masks[id]).toEqual([{ x: 20, y: 130, w: 60, h: 60 }]);
    expect(maxInFlight).toBe(1);
    releases.shift()?.();
    await settle();
    expect(syncs().length).toBe(2);
  });

  it('without masks, keeps the old path: hidden with reason "sibling", no layer sync', async () => {
    const { id } = mountWithSibling();
    await settle();
    expect(occlusionLog.reasonOf(id)).toBe('sibling');
    expect(syncs()).toEqual([]);
  });
});
