// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The reader view and its toggle in a browser panel (#119).
 * Run with: npx vitest run --config apps/desktop/vitest.solid.config.ts
 * Not proven here: extraction on a real page (the script has its own unit
 * tests) or a real webview being parked; only what the panel asks and draws.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const listeners = new Map<string, Array<(e: { payload: unknown }) => void>>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    listeners.set(name, [...(listeners.get(name) ?? []), cb]);
    return () => {};
  }),
}));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const { ReaderView } = await import('./ReaderView');
const { dataStore } = await import('../../store/data');
const { nativeOcclusion } = await import('../../store/native-occlusion');
const { occlusionLog } = await import('../../store/occlusion-log');
const { browserStore } = await import('../../store/browser');
const { setTextSize } = await import('../../store/render-prefs');

const ARTICLE = {
  url: 'https://news.example/a',
  title: 'Council agrees new schedule',
  byline: 'Ada Writer',
  siteName: 'The Daily',
  lang: 'en',
  excerpt: null,
  length: 40,
  truncated: false,
  text: 'The committee met.',
  html: '<p>The committee met. <a href="https://news.example/hearing">Hearing</a> <a href="javascript:x()">bad</a></p><script>window.pwned=1</script><img src="https://news.example/h.jpg" onerror="window.pwned=1">',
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
const flush = async (ms = 0): Promise<void> => {
  if (ms) await new Promise((r) => setTimeout(r, ms));
  await settle();
};

const originals = { raf: globalThis.requestAnimationFrame, rect: Element.prototype.getBoundingClientRect };
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { mode?: string }) => {
    if (cmd === 'browser_tab_reader') return args.mode === 'detect' ? { readerable: true } : { article: ARTICLE };
    return null;
  });
  listeners.clear();
  occlusionLog.resetForTests();
  nativeOcclusion.resetForTests();
  dataStore.clear();
  frames = [];
  (window as unknown as { pwned?: number }).pwned = undefined;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => (frames.push(cb), frames.length)) as typeof requestAnimationFrame;
  Element.prototype.getBoundingClientRect = function () {
    const r = { left: 0, top: 100, width: 400, height: 300, x: 0, y: 100, right: 400, bottom: 400 };
    return { ...r, toJSON: () => r } as DOMRect;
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
  document.body.innerHTML = '';
  setTextSize('normal');
  globalThis.requestAnimationFrame = originals.raf;
  Element.prototype.getBoundingClientRect = originals.rect;
});

function mount(): string {
  const id = dataStore.spawnBrowserPanel('https://news.example/a');
  dispose = render(() => <BrowserPanelBody panelId={id} initialUrl="https://news.example/a" minimized={false} onResizeStart={() => {}} />, host);
  return id;
}
const loaded = (id: string, url = 'https://news.example/a') => listeners.get('browser:page-loaded')!.forEach((h) => h({ payload: { tab_id: id, url } }));
const toggle = () => host.querySelector<HTMLButtonElement>('[data-reader-toggle]');
const reader = () => host.querySelector('[data-reader-view]');

describe('Reader in a browser panel', () => {
  it('shows the button only after the page loads and looks like an article', async () => {
    const id = mount();
    await flush();
    expect(toggle()).toBeNull();
    loaded(id);
    await flush(700);
    expect(invoke).toHaveBeenCalledWith('browser_tab_reader', { tabId: id, mode: 'detect' });
    expect(toggle()).not.toBeNull();
  });

  it('asks nothing of a page that is not a web page, and shows no button when it is not an article', async () => {
    const id = mount();
    loaded(id, 'about:blank');
    await flush(700);
    expect(invoke).not.toHaveBeenCalledWith('browser_tab_reader', expect.anything());
    invoke.mockImplementation(async (_c: string, a: { mode?: string }) => (a.mode === 'detect' ? { readerable: false } : null));
    loaded(id);
    await flush(700);
    expect(toggle()).toBeNull();
  });

  it('opens a sanitised, themed view, parks the webview, and the toggle goes back to the page', async () => {
    setTextSize('x-large');
    const id = mount();
    loaded(id);
    await flush(700);
    toggle()!.click();
    await flush();
    expect(invoke).toHaveBeenCalledWith('browser_tab_reader', { tabId: id, mode: 'extract' });
    const view = reader() as HTMLElement;
    expect(view).not.toBeNull();
    expect(view.querySelector('[data-reader-title]')!.textContent).toBe('Council agrees new schedule');
    expect(view.querySelector('[data-reader-byline]')!.textContent).toBe('Ada Writer · The Daily');
    expect(view.querySelector('[data-reader-body]')!.textContent).toContain('The committee met.');
    expect(view.querySelector('img')!.getAttribute('src')).toBe('https://news.example/h.jpg');
    expect(view.querySelector('script, [onerror]')).toBeNull();
    expect(view.querySelector('a[href^="javascript"]')).toBeNull();
    expect(view.style.getPropertyValue('--uadp-text-scale')).toBe('1.2857142857142858');
    expect(occlusionLog.reasonOf(id)).toBe('reader');
    expect(toggle()!.getAttribute('aria-pressed')).toBe('true');

    toggle()!.click();
    await flush();
    expect(reader()).toBeNull();
    expect(occlusionLog.reasonOf(id)).toBeNull();
  });

  it('opens a clicked link in the tab and leaves the reader', async () => {
    const nav = vi.spyOn(browserStore, 'navigate').mockResolvedValue(undefined);
    const id = mount();
    loaded(id);
    await flush(700);
    toggle()!.click();
    await flush();
    host.querySelector<HTMLAnchorElement>('[data-reader-body] a')!.click();
    await flush();
    expect(nav).toHaveBeenCalledWith(id, 'https://news.example/hearing');
    expect(reader()).toBeNull();
    nav.mockRestore();
  });

  it('a new load closes the view and drops the button until the new page is checked', async () => {
    const id = mount();
    loaded(id);
    await flush(700);
    toggle()!.click();
    await flush();
    expect(reader()).not.toBeNull();
    invoke.mockImplementation(async () => ({ readerable: false }));
    loaded(id, 'https://news.example/home');
    await flush(700);
    expect(reader()).toBeNull();
    expect(toggle()).toBeNull();
  });
});

describe('Reader failures and private tabs', () => {
  it('keeps the button and says so when the extraction fails', async () => {
    const id = mount();
    loaded(id);
    await flush(700);
    invoke.mockImplementation(async () => {
      throw new Error('the page is too large for the reader');
    });
    toggle()!.click();
    await flush();
    expect(reader()).toBeNull();
    expect(toggle()).not.toBeNull();
    expect(host.querySelector('[data-reader-failed]')).not.toBeNull();
  });

  it('shows no image in an ephemeral tab, only its alt text', async () => {
    const id = dataStore.spawnBrowserPanel('https://news.example/a', { profile: { kind: 'ephemeral' } });
    dispose = render(() => <BrowserPanelBody panelId={id} initialUrl="https://news.example/a" minimized={false} profile={{ kind: 'ephemeral' }} onResizeStart={() => {}} />, host);
    loaded(id);
    await flush(700);
    toggle()!.click();
    await flush();
    expect(reader()).not.toBeNull();
    expect(reader()!.querySelector('img')).toBeNull();
  });
});

describe('ReaderView', () => {
  it('falls back to the plain text, and says when the article was cut', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const off = render(
      () => <ReaderView article={{ ...ARTICLE, html: undefined, text: 'One <i>x</i>\n\nTwo', truncated: true }} images onClose={() => {}} onOpenLink={() => {}} />,
      el,
    );
    expect(el.querySelectorAll('[data-reader-body] p').length).toBe(2);
    expect(el.querySelector('[data-reader-body] i')).toBeNull();
    expect(el.querySelector('[data-reader-truncated]')).not.toBeNull();
    off();
  });
});
