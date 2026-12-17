// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Real favicons and page metadata (Rust's `browser:page-meta`): the tab strip, the panel header and the
 * Workspace row show the page's favicon when it arrives and the letter / generic tile otherwise. Through the
 * real FloatingPanel and WorkspaceSidebar. Runs only under `apps/desktop/vitest.solid.config.ts`.
 * Not proven here: a real page, a real fetch (Rust tests cover that), any platform but the mocked IPC.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const handlers = new Map<string, Array<(e: { payload: unknown }) => void>>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, [...(handlers.get(name) ?? []), cb]);
    return () => {};
  }),
}));

const { For } = await import('solid-js');
const FloatingPanel = (await import('../canvas/FloatingPanel')).default;
const WorkspaceSidebar = (await import('../panels/WorkspaceSidebar')).default;
const { dataStore } = await import('../../store/data');
const tabs = await import('../../store/browser-tabs');
const { browserStore } = await import('../../store/browser');
const { setLanguage } = await import('../../store/language');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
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
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const fire = (name: string, payload: unknown) => handlers.get(name)!.forEach((h) => h({ payload }));
const meta = (tab: string, url: string, extra: Record<string, unknown> = {}) =>
  fire('browser:page-meta', { tab_id: tab, url, favicon: PNG, theme_color: '#112233', site_name: 'Example', description: 'A short blurb', ...extra });

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  dataStore.clear();
  frames = [];
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => (frames.push(cb), frames.length)) as typeof requestAnimationFrame;
  Element.prototype.getBoundingClientRect = function () {
    const r = { left: 0, top: 100, width: 400, height: 300, x: 0, y: 100, right: 400, bottom: 400 };
    return { ...r, toJSON: () => r } as unknown as DOMRect;
  };
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  const canvas = document.createElement('div');
  canvas.className = 'astral-canvas';
  document.body.appendChild(canvas);
  dispose = render(
    () => (
      <>
        <For each={dataStore.panels.filter((p) => !p.hidden)}>{(p) => <FloatingPanel panel={p} />}</For>
        <WorkspaceSidebar open onClose={() => {}} />
      </>
    ),
    canvas,
  );
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  globalThis.requestAnimationFrame = originals.raf;
  Element.prototype.getBoundingClientRect = originals.rect;
});

async function twoTabs(): Promise<{ id: string; second: string }> {
  const id = dataStore.spawnBrowserPanel('https://one.test/');
  await settle();
  const second = tabs.newTab(id, 'https://two.test/')!;
  await settle();
  return { id, second };
}

describe('favicons in the tab strip, header and Workspace row', () => {
  it('show the letter until the metadata arrives, then the favicon', async () => {
    const { id, second } = await twoTabs();
    const tab = (t: string) => q(`[data-browser-tab="${t}"]`)!;
    expect(tab(id).querySelector('img[data-favicon]')).toBeNull();
    expect(tab(id).textContent).toContain('O');
    expect(q(`[data-workspace-panel="${id}"] img[data-favicon]`)).toBeNull();

    fire('browser:page-loaded', { tab_id: id, url: 'https://one.test/' });
    meta(id, 'https://one.test/');
    await settle();
    expect(tab(id).querySelector('img[data-favicon]')?.getAttribute('src')).toBe(PNG);
    expect(tab(second).querySelector('img[data-favicon]')).toBeNull();
    expect(tab(second).textContent).toContain('T');
    expect(browserStore.meta(id)?.themeColor).toBe('#112233');
    expect(browserStore.meta(id)?.siteName).toBe('Example');
  });

  it("the Workspace row shows the shown tab's favicon instead of the generic tile, with a tooltip", async () => {
    const { id, second } = await twoTabs();
    expect(q(`[data-workspace-panel="${id}"] [data-ws-tile]`)).not.toBeNull();
    fire('browser:page-loaded', { tab_id: second, url: 'https://two.test/' });
    meta(second, 'https://two.test/');
    await settle();
    const row = q(`[data-workspace-panel="${id}"]`)!;
    expect(row.querySelector('img[data-favicon]')?.getAttribute('src')).toBe(PNG);
    expect(row.querySelector('[data-ws-tile]')).toBeNull();
    const nav = row.querySelector<HTMLElement>('[data-ws-nav]')!;
    expect(nav.title).toBe('two.test\nA short blurb');
    fire('browser:page-title', { tab_id: second, title: 'Two Docs' });
    await settle();
    expect(q<HTMLElement>(`[data-workspace-panel="${id}"] [data-ws-nav]`)!.title).toBe('Two Docs\ntwo.test\nA short blurb');
  });

  it('the panel header shows it before the title', async () => {
    const id = dataStore.spawnBrowserPanel('https://one.test/');
    await settle();
    expect(q('[data-panel-title]')!.previousElementSibling?.tagName).toBe('DIV');
    fire('browser:page-loaded', { tab_id: id, url: 'https://one.test/' });
    meta(id, 'https://one.test/');
    await settle();
    const title = q('[data-panel-title]')!;
    expect(title.previousElementSibling?.tagName).toBe('IMG');
    expect(title.previousElementSibling?.getAttribute('src')).toBe(PNG);
  });

  it('a favicon that does not decode falls back to the letter', async () => {
    const { id } = await twoTabs();
    fire('browser:page-loaded', { tab_id: id, url: 'https://one.test/' });
    meta(id, 'https://one.test/');
    await settle();
    const img = q(`[data-browser-tab="${id}"] img[data-favicon]`)!;
    img.dispatchEvent(new Event('error'));
    await settle();
    expect(q(`[data-browser-tab="${id}"] img[data-favicon]`)).toBeNull();
    expect(q(`[data-browser-tab="${id}"]`)!.textContent).toContain('O');
  });
});

describe('private panels in the Workspace list', () => {
  it('a private row has the violet look and a "Private" marker; a normal row has neither', async () => {
    const normal = dataStore.spawnBrowserPanel('https://one.test/');
    const priv = dataStore.spawnBrowserPanel('https://two.test/', { profile: { kind: 'ephemeral' } });
    await settle();
    const p = q(`[data-workspace-panel="${priv}"]`)!;
    expect(p.getAttribute('data-ws-private')).toBe('true');
    expect(p.style.background).toContain('--private-bg');
    expect(p.style.border).toContain('--private-border');
    const marker = p.querySelector('[data-ws-private-marker]')!;
    expect(marker.getAttribute('aria-label')).toBe('Private');
    expect(marker.getAttribute('title')).toBe('Private');
    const n = q(`[data-workspace-panel="${normal}"]`)!;
    expect(n.hasAttribute('data-ws-private')).toBe(false);
    expect(n.querySelector('[data-ws-private-marker]')).toBeNull();
    expect(n.style.background).not.toContain('--private');
  });

  it('a hidden private row keeps the tint, muted', async () => {
    const priv = dataStore.spawnBrowserPanel('https://two.test/', { profile: { kind: 'ephemeral' } });
    await settle();
    dataStore.hidePanel(priv);
    await settle();
    const p = q(`[data-workspace-panel="${priv}"]`)!;
    expect(p.getAttribute('data-ws-private')).toBe('true');
    expect(p.style.background).toContain('--private-bg');
    expect(p.style.background).toContain('45%');
    expect(p.querySelector('[data-ws-private-marker]')).not.toBeNull();
  });
});

describe('what the store accepts', () => {
  it('drops a favicon that is not a data: image, and a meta for a page the tab left', async () => {
    const id = dataStore.spawnBrowserPanel('https://one.test/');
    await settle();
    fire('browser:page-loaded', { tab_id: id, url: 'https://one.test/' });
    meta(id, 'https://one.test/', { favicon: 'https://evil.test/x.png' });
    expect(browserStore.meta(id)?.favicon).toBeNull();
    meta(id, 'https://one.test/', { favicon: 'data:image/svg+xml;base64,PHN2Zz4=' });
    expect(browserStore.meta(id)?.favicon).toBeNull();
    meta(id, 'https://other.test/');
    expect(browserStore.meta(id)?.url).toBe('https://one.test/');
  });

  it("navigating to another site clears the old site's icon until the new metadata arrives", async () => {
    const id = dataStore.spawnBrowserPanel('https://one.test/');
    await settle();
    fire('browser:page-loaded', { tab_id: id, url: 'https://one.test/' });
    meta(id, 'https://one.test/');
    expect(browserStore.meta(id)?.favicon).toBe(PNG);
    fire('browser:page-loaded', { tab_id: id, url: 'https://one.test/more' });
    expect(browserStore.meta(id)?.favicon).toBe(PNG);
    fire('browser:page-loaded', { tab_id: id, url: 'https://elsewhere.test/' });
    expect(browserStore.meta(id)).toBeUndefined();
  });
});
