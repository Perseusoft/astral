// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render, Portal } = await import('solid-js/web');
const { createSignal, Show } = await import('solid-js');

/**
 * Popups versus native webviews, and native webviews versus panel motion —
 * rendered for real (Solid client build), every `invoke` watched.
 *
 * Run with: npx vitest run --config apps/desktop/vitest.solid.config.ts
 *
 * What it does not prove: that WebKit draws the menu above the page once the
 * webview is parked, or that the webview lands on the exact pixel. There is no
 * window system here; it proves which webviews are asked to move, and when.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { StreamingPanelBody } = await import('../components/streaming/StreamingPanelBody');
const { streamingStore } = await import('./streaming');
const { dataStore } = await import('./data');
const { nativeOcclusion, watchNativeOccluders, occludeNativeViews } = await import('./native-occlusion');
const { default: ArrangeMenu } = await import('../components/canvas/ArrangeMenu');

/* ── Layout, faked ─────────────────────────────────────────────────────── */

type Box = { left: number; top: number; width: number; height: number };
const boxes = new WeakMap<Element, Box>();
function setBox(el: Element, b: Box): void {
  boxes.set(el, b);
}
function domRect(b: Box): DOMRect {
  const r = { ...b, x: b.left, y: b.top, right: b.left + b.width, bottom: b.top + b.height };
  return { ...r, toJSON: () => r } as unknown as DOMRect;
}

/** Manual frames: nothing runs until `flush()`. */
let frames: FrameRequestCallback[] = [];
function flush(rounds = 5): void {
  for (let i = 0; i < rounds && frames.length > 0; i++) {
    const batch = frames;
    frames = [];
    for (const cb of batch) cb(0);
  }
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) {
    flush();
    await new Promise((r) => setTimeout(r, 0));
  }
};

const callsTo = (command: string): unknown[][] => invoke.mock.calls.filter((c) => String(c[0]) === command);
const hidden = (): string[] => callsTo('browser_tab_hide').map((c) => (c[1] as { tabId: string }).tabId);

const originals = {
  raf: globalThis.requestAnimationFrame,
  caf: globalThis.cancelAnimationFrame,
  rect: Element.prototype.getBoundingClientRect,
};

let disposers: (() => void)[] = [];
let host: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((command: string, args?: { serviceId?: string }) =>
    command === 'streaming_app_mount' ? Promise.resolve(`tab-${args?.serviceId}`) : Promise.resolve(null),
  );
  streamingStore.resetForTests();
  nativeOcclusion.resetForTests();
  dataStore.clear();
  frames = [];
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return domRect(boxes.get(this) ?? { left: 0, top: 0, width: 0, height: 0 });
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
  for (const d of disposers.reverse()) d();
  disposers = [];
  host.remove();
  document.body.innerHTML = '';
  globalThis.requestAnimationFrame = originals.raf;
  globalThis.cancelAnimationFrame = originals.caf;
  Element.prototype.getBoundingClientRect = originals.rect;
});

/** A panel frame with a streaming surface whose placeholder sits at `box`. */
function surface(serviceId: string, box: Box, frame?: HTMLElement): HTMLElement {
  const parent = frame ?? host;
  const slot = document.createElement('div');
  parent.appendChild(slot);
  disposers.push(
    render(
      () => (
        <StreamingPanelBody
          panelId={`panel-${serviceId}`}
          serviceId={serviceId}
          serviceName={serviceId}
          minimized={false}
          onResizeStart={() => {}}
        />
      ),
      slot,
    ),
  );
  const ph = slot.querySelector(`[data-streaming-surface="${serviceId}"]`)!;
  setBox(ph, box);
  return ph as HTMLElement;
}

const LEFT: Box = { left: 0, top: 100, width: 400, height: 300 };
const RIGHT: Box = { left: 500, top: 100, width: 400, height: 300 };

function popup(box: Box, attrs: Record<string, string> = { role: 'menu' }): HTMLElement {
  const el = document.createElement('div');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.style.position = 'fixed';
  setBox(el, box);
  return el;
}

/* ── Occlusion ─────────────────────────────────────────────────────────── */

describe('a popup hides only the native webviews it crosses', () => {
  it('hides the intersecting surface, leaves the other alone, restores on close', async () => {
    disposers.push(watchNativeOccluders(document.body));
    surface('netflix', LEFT);
    surface('twitch', RIGHT);
    await settle();
    expect(callsTo('streaming_app_mount')).toHaveLength(2);
    expect(hidden()).toEqual([]);

    const menu = popup({ left: 300, top: 120, width: 150, height: 200 });
    document.body.appendChild(menu);
    await settle();
    expect(hidden()).toEqual(['tab-netflix']);

    invoke.mockClear();
    menu.remove();
    await settle();
    // Restored at its own rect; the other surface was never hidden.
    const restored = callsTo('browser_tab_set_bounds').map((c) => c[1]);
    expect(restored).toContainEqual({ tabId: 'tab-netflix', x: 0, y: 100, w: 400, h: 300 });
    expect(hidden()).toEqual([]);
  });

  it('hides both when the popup spans both, and neither when it spans none', async () => {
    disposers.push(watchNativeOccluders(document.body));
    surface('netflix', LEFT);
    surface('twitch', RIGHT);
    await settle();

    const clear = popup({ left: 0, top: 500, width: 900, height: 50 });
    document.body.appendChild(clear);
    await settle();
    expect(hidden()).toEqual([]);

    clear.remove();
    const wide = popup({ left: 0, top: 150, width: 900, height: 50 }, { role: 'listbox' });
    document.body.appendChild(wide);
    await settle();
    expect(new Set(hidden())).toEqual(new Set(['tab-netflix', 'tab-twitch']));
  });

  it('restores when the component that rendered the popup unmounts', async () => {
    disposers.push(watchNativeOccluders(document.body));
    surface('netflix', LEFT);
    await settle();

    const [open, setOpen] = createSignal(true);
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    const stop = render(
      () => (
        <Show when={open()}>
          <Portal>
            <div
              role="menu"
              style={{ position: 'fixed' }}
              ref={(el) => setBox(el, { left: 10, top: 110, width: 100, height: 100 })}
            />
          </Portal>
        </Show>
      ),
      slot,
    );
    await settle();
    expect(hidden()).toEqual(['tab-netflix']);
    expect(nativeOcclusion.popupRects()).toHaveLength(1);

    setOpen(false);
    await settle();
    expect(nativeOcclusion.popupRects()).toHaveLength(0);
    stop();
  });

  it('ignores in-flow dialogs, opted-out elements and popups still being placed', async () => {
    disposers.push(watchNativeOccluders(document.body));
    surface('netflix', LEFT);
    await settle();

    const inFlow = popup({ left: 10, top: 110, width: 100, height: 100 }, { role: 'dialog' });
    inFlow.style.position = 'relative';
    const optedOut = popup({ left: 10, top: 110, width: 100, height: 100 }, { 'data-native-occluder': 'off', role: 'menu' });
    const placing = popup({ left: 10, top: 110, width: 100, height: 100 }, { role: 'menu', 'data-native-placing': '' });
    document.body.append(inFlow, optedOut, placing);
    await settle();
    expect(hidden()).toEqual([]);

    // Placed: now it counts.
    placing.removeAttribute('data-native-placing');
    await settle();
    expect(hidden()).toEqual(['tab-netflix']);
  });

  it('tracks an explicitly registered element with no role (data-native-occluder / occludeNativeViews)', async () => {
    surface('netflix', LEFT);
    await settle();
    const bar = popup({ left: 10, top: 110, width: 100, height: 40 }, {});
    document.body.appendChild(bar);
    const release = occludeNativeViews(bar);
    await settle();
    expect(hidden()).toEqual(['tab-netflix']);
    release();
    expect(nativeOcclusion.popupRects()).toHaveLength(0);
  });

  it('keeps a parked surface in the registry so placement still avoids it', async () => {
    disposers.push(watchNativeOccluders(document.body));
    surface('netflix', LEFT);
    await settle();
    document.body.appendChild(popup({ left: 10, top: 110, width: 100, height: 100 }));
    await settle();
    expect(nativeOcclusion.surfaceRects()).toContainEqual({ x: 0, y: 100, w: 400, h: 300 });
  });
});

/* ── Panel motion ──────────────────────────────────────────────────────── */

function panelFrame(box: Box): HTMLElement {
  const frame = document.createElement('div');
  frame.className = 'astral-floating-panel';
  setBox(frame, box);
  host.appendChild(frame);
  return frame;
}

/** Fake Web Animations on the frame. */
function animate(frame: HTMLElement, list: { transform: boolean }[]): void {
  (frame as HTMLElement & { getAnimations: () => Animation[] }).getAnimations = () =>
    list.map(
      (a) =>
        ({
          playState: 'running',
          pending: false,
          effect: { target: frame, getKeyframes: () => [a.transform ? { transform: 'scale(0.94)' } : { left: '0px' }] },
        }) as unknown as Animation,
    );
}

describe('the webview follows the panel, and lands where the panel ends up', () => {
  it('does not mount at the entrance animation\'s first frame; mounts at the settled rect', async () => {
    const frame = panelFrame({ left: 48, top: 27, width: 959, height: 598 });
    animate(frame, [{ transform: true }]);
    const ph = surface('twitch', { left: 38, top: 112, width: 901, height: 495 }, frame);
    await settle();
    expect(callsTo('streaming_app_mount')).toHaveLength(0);

    // Settled: the real geometry.
    animate(frame, []);
    setBox(ph, { left: 49, top: 98, width: 957, height: 526 });
    frame.dispatchEvent(new Event('animationend'));
    await settle();
    const mount = callsTo('streaming_app_mount');
    expect(mount).toHaveLength(1);
    expect(mount[0][1]).toEqual({ serviceId: 'twitch', x: 49, y: 98, w: 957, h: 526 });
  });

  it('resends bounds after an arrangement transition ends, at the final position', async () => {
    const frame = panelFrame({ left: 48, top: 27, width: 959, height: 598 });
    const ph = surface('twitch', { left: 49, top: 98, width: 957, height: 526 }, frame);
    await settle();
    expect(callsTo('streaming_app_mount')).toHaveLength(1);
    invoke.mockClear();

    // The arrangement menu snaps the panel left: a 300ms left/top/width/height
    // transition. Mid-flight and then settled; only end events say so.
    animate(frame, [{ transform: false }]);
    frame.dispatchEvent(new Event('transitionrun'));
    setBox(ph, { left: 30, top: 98, width: 700, height: 526 });
    flush(1);
    animate(frame, []);
    setBox(ph, { left: 11, top: 98, width: 500, height: 526 });
    frame.dispatchEvent(new Event('transitionend'));
    await settle();
    const last = callsTo('browser_tab_set_bounds').at(-1)?.[1];
    expect(last).toEqual({ tabId: 'tab-twitch', x: 11, y: 98, w: 500, h: 526 });
  });

  it('ignores transition events bubbling up from inside the panel', async () => {
    const frame = panelFrame({ left: 0, top: 0, width: 500, height: 500 });
    const ph = surface('twitch', { left: 1, top: 70, width: 498, height: 429 }, frame);
    await settle();
    invoke.mockClear();
    // A header button's hover transition.
    const child = document.createElement('button');
    frame.appendChild(child);
    child.dispatchEvent(new Event('transitionend', { bubbles: true }));
    setBox(ph, { left: 1, top: 70, width: 498, height: 429 });
    await settle();
    expect(callsTo('browser_tab_set_bounds')).toHaveLength(0);
  });
});

/* ── The arrangement menu ──────────────────────────────────────────────── */

describe('the arrangement menu opens clear of native webviews when it can', () => {
  function openMenu(frameBox: Box, buttonBox: Box): HTMLElement {
    const frame = panelFrame(frameBox);
    const slot = document.createElement('div');
    frame.appendChild(slot);
    disposers.push(render(() => <ArrangeMenu panelId="p" accent="#f00" />, slot));
    const button = slot.querySelector('button')!;
    setBox(button, buttonBox);
    button.click();
    const menu = document.querySelector('[data-arrange-menu]') as HTMLElement;
    setBox(menu, { left: 0, top: 0, width: 236, height: 300 });
    return menu;
  }

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  });

  it('beside the panel when the spot under the button is a webview and the window has room', async () => {
    nativeOcclusion.reportSurface('panel:p', { x: 49, y: 98, w: 598, h: 526 });
    const menu = openMenu({ left: 48, top: 27, width: 600, height: 598 }, { left: 600, top: 34, width: 22, height: 22 });
    // Provisional: invisible and flagged, so nothing is hidden for it.
    expect(menu.hasAttribute('data-native-placing')).toBe(true);
    expect(menu.style.visibility).toBe('hidden');
    flush(1);
    expect(menu.hasAttribute('data-native-placing')).toBe(false);
    expect(menu.style.visibility).toBe('visible');
    expect(menu.style.left).toBe(`${48 + 600 + 6}px`);
  });

  it('under the button when nothing native is there', async () => {
    const menu = openMenu({ left: 48, top: 27, width: 600, height: 598 }, { left: 600, top: 34, width: 22, height: 22 });
    flush(1);
    expect(menu.style.left).toBe(`${622 - 236}px`);
    expect(menu.style.top).toBe(`${56 + 6}px`);
  });
});
