// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { createSignal } = await import('solid-js');

/**
 * The streaming now-playing pill and its popover, rendered for real, with every
 * `invoke` watched.
 *
 * What it pins is the IPC: the popover moves the service's own webview onto
 * the 16:9 box with **the rect it measured** (`streaming_media_mini_enter`), and
 * every way it goes away — close button, Escape, a click outside, unmount, the
 * item losing its video — ends in exactly one `streaming_media_mini_exit`, after
 * the enter, never before. A popover that left without exiting would leave a
 * service's player painted over the canvas at the popover's rect.
 *
 * ## What it does not prove
 *
 * That the video appears in the box. There is no WebKit and no window system
 * here; jsdom has no layout, so the rect is a stub. Runs only under
 * `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { StreamingNowPlayingPill, popoverLayout } = await import('./StreamingNowPlaying');
const { browserOverlays } = await import('../../store/browser');
const { nativeOcclusion } = await import('../../store/native-occlusion');
const { dataStore } = await import('../../store/data');
import type { StreamingNowPlaying } from '../../lib/commands';

const BOX = { x: 900, y: 52, left: 900, top: 52, right: 1220, bottom: 232, width: 320, height: 180 };

const np = (over: Partial<StreamingNowPlaying> = {}): StreamingNowPlaying => ({
  serviceId: 'crunchyroll',
  serviceName: 'Crunchyroll',
  tabId: 'streaming-app-crunchyroll',
  surface: 'mounted',
  title: 'Episode 1',
  artist: 'Frieren',
  artwork: null,
  playing: true,
  muted: false,
  position: 60,
  duration: 1440,
  live: false,
  hasVideo: true,
  ...over,
});

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const [item, setItem] = createSignal<StreamingNowPlaying>(np());

const calls = (command: string) => invoke.mock.calls.filter((c) => c[0] === command);
const order = () => invoke.mock.calls.map((c) => String(c[0])).filter((c) => c.startsWith('streaming_media_mini'));
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) =>
    cmd === 'streaming_media_mini_enter' ? Promise.resolve('streaming-app-crunchyroll') : Promise.resolve(null),
  );
  dataStore.clear();
  setItem(np());
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...BOX, toJSON: () => BOX } as unknown as DOMRect;
  };
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  globalThis.requestAnimationFrame = originalRaf;
});

function mount(): void {
  dispose = render(() => <StreamingNowPlayingPill np={item()} />, host);
}

function openPopover(): void {
  host.querySelector<HTMLButtonElement>('[data-streaming-pill-open]')!.click();
}

const popover = () => document.querySelector('[data-streaming-popover]');

describe('the pill', () => {
  it('shows the title, the series, and the brand mark when there is no artwork', () => {
    mount();
    expect(host.textContent).toContain('Episode 1');
    expect(host.textContent).toContain('Frieren');
    expect(host.querySelector('[data-brand-mark="crunchyroll"]')).not.toBeNull();
  });

  it('shows the artwork instead when Rust sent one', () => {
    setItem(np({ artwork: 'https://img.example.com/a.jpg' }));
    mount();
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://img.example.com/a.jpg');
    expect(host.querySelector('[data-brand-mark]')).toBeNull();
  });

  it('falls back to the service name when there is no artist', () => {
    setItem(np({ artist: '' }));
    mount();
    expect(host.textContent).toContain('Crunchyroll');
  });

  it('drives the surface with Rust\'s argument names', async () => {
    mount();
    for (const action of ['prev', 'toggle', 'next']) {
      host.querySelector<HTMLButtonElement>(`[data-media-action="${action}"]`)!.click();
    }
    await settle();
    expect(calls('streaming_media_control').map((c) => c[1])).toEqual([
      { serviceId: 'crunchyroll', action: 'prev' },
      { serviceId: 'crunchyroll', action: 'toggle' },
      { serviceId: 'crunchyroll', action: 'next' },
    ]);
  });

  it('hides the progress bar for a live stream and for an unknown length', () => {
    mount();
    expect(host.querySelector('[data-media-progress]')).not.toBeNull();
    setItem(np({ live: true, duration: null }));
    expect(host.querySelector('[data-media-progress]')).toBeNull();
    expect(host.querySelector('[data-media-live]')).not.toBeNull();
    setItem(np({ duration: null }));
    expect(host.querySelector('[data-media-progress]')).toBeNull();
  });
});

describe('the video popover', () => {
  it('enters mini mode with the rect it measured', async () => {
    mount();
    openPopover();
    await settle();
    expect(popover()).not.toBeNull();
    expect(document.querySelector('[data-streaming-popover-video]')).not.toBeNull();
    expect(calls('streaming_media_mini_enter').map((c) => c[1])).toEqual([
      { serviceId: 'crunchyroll', x: 900, y: 52, w: 320, h: 180 },
    ]);
  });

  it('registers the mini webview at the popover box while it is there, and drops it on close', async () => {
    nativeOcclusion.resetForTests();
    mount();
    openPopover();
    await settle();
    expect(nativeOcclusion.surfaceRects()).toEqual([{ x: 900, y: 52, w: 320, h: 180 }]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(nativeOcclusion.surfaceRects()).toEqual([]);
  });

  it('does not re-enter on a playhead-only update', async () => {
    mount();
    openPopover();
    await settle();
    setItem(np({ position: 61 }));
    setItem(np({ position: 62 }));
    await settle();
    expect(calls('streaming_media_mini_enter')).toHaveLength(1);
  });

  it('moves the box again when a window resize changes the layout', async () => {
    const originalWidth = window.innerWidth;
    mount();
    openPopover();
    await settle();
    // The box is now somewhere else, and the window narrower.
    Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
      const r = this.hasAttribute('data-streaming-popover-video') ? { ...BOX, left: 500, x: 500, right: 820 } : BOX;
      return { ...r, toJSON: () => r } as unknown as DOMRect;
    };
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700 });
    window.dispatchEvent(new Event('resize'));
    await settle();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    const enters = calls('streaming_media_mini_enter').map((c) => c[1] as { x: number });
    expect(enters).toHaveLength(2);
    expect(enters.at(-1)?.x).toBe(500);
    expect(calls('streaming_media_mini_exit')).toHaveLength(0);
  });

  for (const [how, close] of [
    ['the close button', () => document.querySelector<HTMLButtonElement>('[data-streaming-popover-close]')!.click()],
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['a click outside', () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))],
    ['the pill again', () => openPopover()],
  ] as const) {
    it(`exits mini mode exactly once on ${how}, after the enter`, async () => {
      mount();
      openPopover();
      await settle();
      close();
      await settle();
      expect(popover()).toBeNull();
      expect(calls('streaming_media_mini_exit').map((c) => c[1])).toEqual([{ serviceId: 'crunchyroll' }]);
      expect(order()).toEqual(['streaming_media_mini_enter', 'streaming_media_mini_exit']);
    });
  }

  it('a click inside the popover does not close it', async () => {
    mount();
    openPopover();
    await settle();
    popover()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await settle();
    expect(popover()).not.toBeNull();
    expect(calls('streaming_media_mini_exit')).toHaveLength(0);
  });

  it('exits mini mode when unmounted while open', async () => {
    mount();
    openPopover();
    await settle();
    dispose!();
    dispose = undefined;
    await settle();
    expect(calls('streaming_media_mini_exit')).toHaveLength(1);
    expect(popover()).toBeNull();
  });

  it('exits after an enter that is still in flight, never before it', async () => {
    let land: (v: string) => void = () => {};
    invoke.mockImplementation((cmd: string) =>
      cmd === 'streaming_media_mini_enter' ? new Promise<string>((r) => { land = r; }) : Promise.resolve(null),
    );
    mount();
    openPopover();
    await settle();
    dispose!();
    dispose = undefined;
    await settle();
    expect(order()).toEqual(['streaming_media_mini_enter']);
    land('streaming-app-crunchyroll');
    await settle();
    expect(order()).toEqual(['streaming_media_mini_enter', 'streaming_media_mini_exit']);
  });

  it('exits when the item loses its video while open', async () => {
    mount();
    openPopover();
    await settle();
    setItem(np({ hasVideo: false }));
    await settle();
    expect(calls('streaming_media_mini_exit')).toHaveLength(1);
    expect(document.querySelector('[data-streaming-popover-video]')).toBeNull();
    expect(document.querySelector('[data-streaming-popover-novideo]')).not.toBeNull();
  });

  it('shows controls only, and never enters, for a service in its own window', async () => {
    setItem(np({ surface: 'window', tabId: null }));
    mount();
    openPopover();
    await settle();
    expect(popover()).not.toBeNull();
    expect(document.querySelector('[data-streaming-popover-video]')).toBeNull();
    expect(calls('streaming_media_mini_enter')).toHaveLength(0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(calls('streaming_media_mini_exit')).toHaveLength(0);
  });

  it('shows Rust\'s refusal in the box when the enter fails', async () => {
    invoke.mockImplementation((cmd: string) =>
      cmd === 'streaming_media_mini_enter' ? Promise.reject('Crunchyroll is not mounted, so it cannot be shown as a popover') : Promise.resolve(null),
    );
    mount();
    openPopover();
    await settle();
    expect(document.querySelector('[data-streaming-popover-video]')?.textContent).toContain('is not mounted');
  });

  it('registers a browser blocker while open, and drops it on close', async () => {
    mount();
    expect(browserOverlays.isBlocked()).toBe(false);
    openPopover();
    await settle();
    expect(browserOverlays.isBlocked()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(browserOverlays.isBlocked()).toBe(false);
  });

  it('"go to panel" restores the service\'s panel and closes the popover', async () => {
    const id = dataStore.spawnStreamingPanel('crunchyroll', 'Crunchyroll');
    dataStore.toggleMinimize(id);
    mount();
    openPopover();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-streaming-go-to-panel]')!.click();
    await settle();
    expect(dataStore.panels.find((p) => p.id === id)?.minimized).toBe(false);
    expect(popover()).toBeNull();
    expect(calls('streaming_media_mini_exit')).toHaveLength(1);
  });

  it('"go to window" focuses the service\'s window', async () => {
    setItem(np({ surface: 'window', tabId: null }));
    mount();
    openPopover();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-streaming-go-to-panel]')!.click();
    await settle();
    expect(calls('streaming_app_open').map((c) => c[1])).toEqual([{ serviceId: 'crunchyroll' }]);
  });
});

describe('popoverLayout', () => {
  it('is 16:9, under the anchor, and clamped into the window', () => {
    const anchor = { left: 1200, width: 200, bottom: 40 } as DOMRect;
    const l = popoverLayout(anchor, { width: 1280, height: 800 });
    expect(l.videoW).toBe(320);
    expect(l.videoH).toBe(180);
    expect(l.top).toBe(46);
    expect(l.left + l.videoW + 20).toBeLessThanOrEqual(1280 - 8);

    const small = popoverLayout(anchor, { width: 300, height: 800 });
    expect(small.videoW).toBeLessThan(320);
    expect(small.left).toBeGreaterThanOrEqual(8);
    expect(Math.abs(small.videoH - (small.videoW * 9) / 16)).toBeLessThanOrEqual(1);
  });
});
