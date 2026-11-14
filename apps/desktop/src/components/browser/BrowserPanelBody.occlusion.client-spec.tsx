// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Which reason BrowserPanelBody records for each way its webview is hidden.
 * Run with: npx vitest run --config apps/desktop/vitest.solid.config.ts
 * Not proven here: that a real webview moves; only what is recorded.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const { dataStore } = await import('../../store/data');
const { browserOverlays } = await import('../../store/browser');
const { nativeOcclusion } = await import('../../store/native-occlusion');
const { occlusionLog } = await import('../../store/occlusion-log');
const { createSignal } = await import('solid-js');

type Box = { left: number; top: number; width: number; height: number };
const boxes = new WeakMap<Element, Box>();
const DEFAULT: Box = { left: 0, top: 100, width: 400, height: 300 };
const domRect = (b: Box): DOMRect => {
  const r = { ...b, x: b.left, y: b.top, right: b.left + b.width, bottom: b.top + b.height };
  return { ...r, toJSON: () => r } as unknown as DOMRect;
};

let frames: FrameRequestCallback[] = [];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) {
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
  browserOverlays.unblock('test');
  document.body.innerHTML = '';
  globalThis.requestAnimationFrame = originals.raf;
  Element.prototype.getBoundingClientRect = originals.rect;
});

function mount(minimized = () => false): string {
  const id = dataStore.spawnBrowserPanel('https://example.test/private-path');
  dispose = render(
    () => <BrowserPanelBody panelId={id} initialUrl="https://example.test/private-path" minimized={minimized()} onResizeStart={() => {}} />,
    host,
  );
  return id;
}

const reasons = () => occlusionLog.entries().map((e) => e.reason);

describe('BrowserPanelBody records why its webview is hidden', () => {
  it('records "global" for a blocking overlay and a show when it closes', async () => {
    const id = mount();
    await settle();
    browserOverlays.block('test');
    await settle();
    expect(occlusionLog.reasonOf(id)).toBe('global');
    browserOverlays.unblock('test');
    await settle();
    expect(occlusionLog.reasonOf(id)).toBeNull();
    expect(reasons()).toEqual(['global', null]);
  });

  it('records "minimized"', async () => {
    const [min, setMin] = createSignal(false);
    const id = mount(min);
    await settle();
    setMin(true);
    await settle();
    expect(occlusionLog.reasonOf(id)).toBe('minimized');
  });

  it('records "popup" with a static occluder kind', async () => {
    const id = mount();
    await settle();
    nativeOcclusion.coverPopup('devtools-resize:tab-1', { x: 100, y: 150, w: 50, h: 50 });
    await settle();
    expect(occlusionLog.reasonOf(id)).toBe('popup');
    expect(occlusionLog.entries()[0].occluder).toBe('devtools-resize');
  });

  it('records "sidebar" when the canvas clips the placeholder horizontally', async () => {
    const wrap = document.createElement('div');
    wrap.className = 'astral-canvas-wrap';
    document.body.appendChild(wrap);
    boxes.set(wrap, { left: 200, top: 0, width: 1000, height: 800 });
    const id = mount();
    await settle();
    expect(occlusionLog.reasonOf(id)).toBe('sidebar');
  });

  it('records "sibling" when a higher panel overlaps, and no URL ever', async () => {
    const id = mount();
    const other = dataStore.spawnBrowserPanel('https://other.test/secret');
    const el = document.createElement('div');
    el.setAttribute('data-panel-id', other);
    document.body.appendChild(el);
    boxes.set(el, { left: 100, top: 150, width: 100, height: 100 });
    await settle();
    expect(occlusionLog.reasonOf(id)).toBe('sibling');
    expect(JSON.stringify(occlusionLog.entries())).not.toMatch(/https?:|example\.test|secret/);
  });
});
