// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Snap layouts (#164) through the real FloatingPanel: dragging the header to an
 * edge arms a preview, dropping applies it, Alt disables it, and pulling a
 * snapped panel out gives its old size back and unlinks it.
 *
 * jsdom has no layout: `.astral-canvas` is a stub element with a fixed box at
 * (100, 50), and requestAnimationFrame is run by hand.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: FloatingPanel } = await import('./FloatingPanel');
const { dataStore } = await import('../../store/data');
const { snapPreview, setSnapPreview } = await import('../../store/arrangement');
const { setLanguage } = await import('../../store/language');

const CANVAS = { left: 100, top: 50, width: 1226, height: 656 };
let frames: FrameRequestCallback[] = [];
const flushFrames = () => {
  const run = frames;
  frames = [];
  run.forEach((cb) => cb(0));
};
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const panel = () => dataStore.panels.find((p) => p.id === 'snap-a')!;
const header = () => document.querySelector<HTMLElement>('[data-tour="panel-header"]')!;
const mouse = (type: string, x: number, y: number, init: MouseEventInit = {}, target: EventTarget = window) =>
  target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, ...init }));
// A point in canvas coordinates, as client coordinates.
const at = (x: number, y: number) => ({ x: CANVAS.left + x, y: CANVAS.top + y });

beforeEach(async () => {
  setLanguage('en');
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.getBoundingClientRect = function () {
    const isCanvas = (this as HTMLElement).classList?.contains('astral-canvas');
    const w = isCanvas ? CANVAS.width : 300;
    const h = isCanvas ? CANVAS.height : 200;
    const l = isCanvas ? CANVAS.left : 0;
    const t = isCanvas ? CANVAS.top : 0;
    return { x: l, y: t, left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, toJSON: () => ({}) } as DOMRect;
  };
  dataStore.clear();
  dataStore.spawnBrowserPanel('https://a.test/', { id: 'snap-a' });
  dataStore.movePanel('snap-a', 300, 200);
  dataStore.resizePanel('snap-a', 500, 400);
  setSnapPreview(null);
  const canvas = document.createElement('div');
  canvas.className = 'astral-canvas';
  document.body.appendChild(canvas);
  host = document.createElement('div');
  canvas.appendChild(host);
  dispose = render(() => <FloatingPanel panel={panel()} />, host);
  await settle();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

function drag(to: { x: number; y: number }, init: MouseEventInit = {}) {
  const from = at(600, 210);
  mouse('mousedown', from.x, from.y, {}, header());
  mouse('mousemove', to.x, to.y, init);
  flushFrames();
}

describe('dragging a panel to an edge', () => {
  it('shows the preview of the left half and the drop applies it', async () => {
    const p = at(3, 300);
    drag(p);
    expect(snapPreview()?.target).toBe('left');
    expect(snapPreview()?.rect.x).toBe(10);
    mouse('mouseup', p.x, p.y);
    expect(snapPreview()).toBeNull();
    expect(panel().snap).toMatchObject({ kind: 'half', slot: 'left' });
    expect(panel().x).toBe(10);
    expect(panel().height).toBe(636);
  });

  it('a corner is a quarter and the top edge fills the canvas region', () => {
    drag(at(4, 40));
    expect(snapPreview()?.target).toBe('top-left');
    mouse('mouseup', 0, 0);
    expect(panel().snap?.kind).toBe('quarter');

    dispose?.();
    dataStore.clearSnap('snap-a');
    host.innerHTML = '';
    dispose = render(() => <FloatingPanel panel={panel()} />, host);
    drag(at(600, 2));
    expect(snapPreview()?.target).toBe('fill');
    expect(snapPreview()?.rect).toEqual({ x: 10, y: 10, width: 1206, height: 636 });
  });

  it('holding Alt disables snapping: no preview, the panel stays where it was dropped', () => {
    const p = at(3, 300);
    drag(p, { altKey: true });
    expect(snapPreview()).toBeNull();
    mouse('mouseup', p.x, p.y);
    expect(panel().snap).toBeUndefined();
  });

  it('does not draw a preview in the middle of the canvas', () => {
    drag(at(600, 300));
    expect(snapPreview()).toBeNull();
  });
});

describe('leaving a slot', () => {
  it('pulling a snapped panel out unlinks it and gives back its old size', async () => {
    const edge = at(3, 300);
    drag(edge);
    mouse('mouseup', edge.x, edge.y);
    expect(panel().snap).toBeDefined();

    mouse('mousedown', edge.x + 200, edge.y, {}, header());
    // A small wobble stays in the slot.
    mouse('mousemove', edge.x + 203, edge.y);
    flushFrames();
    expect(panel().snap).toBeDefined();
    // A real drag leaves it.
    const out = at(700, 300);
    mouse('mousemove', out.x, out.y);
    flushFrames();
    expect(panel().snap).toBeUndefined();
    expect(panel().width).toBe(500);
    expect(panel().height).toBe(400);
    mouse('mouseup', out.x, out.y);
    expect(panel().snap).toBeUndefined();
  });
});
