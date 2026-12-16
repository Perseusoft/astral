// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Tabs inside a browser panel (#214), through the real FloatingPanel and
 * BrowserPanelBody: new tab and close, which webview is shown (the IPC calls),
 * reorder, grouping one browser panel into another, pulling a tab out, private
 * panels, session restore, the MCP activate/close events and the keyboard.
 *
 * Run with apps/desktop/vitest.solid.config.ts. jsdom has no layout: every
 * element reports the same box and requestAnimationFrame is run by hand. Not
 * proven here: that a real native webview hides and shows, that a drag works
 * over a live page, or any platform but the mocked IPC.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
const runAgentAction = vi.fn(async () => {});
vi.mock('../../lib/agent-action', () => ({ runAgentAction: (...args: unknown[]) => runAgentAction(...(args as [])) }));

const { For } = await import('solid-js');
const FloatingPanel = (await import('../canvas/FloatingPanel')).default;
const { dataStore } = await import('../../store/data');
const { setDraggingPanelId } = await import('../../store/selection');
const { occlusionLog } = await import('../../store/occlusion-log');
const tabs = await import('../../store/browser-tabs');
const { focusPanel } = await import('../../store/panel-focus');
const { handleActivateTab, handleCloseTab } = await import('../../store/devmcp');
const { buildWorkspaceSnapshot } = await import('../../lib/session-restore');
const { activeTabOf, panelTabIds } = await import('../../lib/browser-tabs');
const { browserStore } = await import('../../store/browser');
const { setLanguage } = await import('../../store/language');
import type { FloatingPanel as PanelType } from '../../store/data';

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

const calls = (cmd: string): Record<string, unknown>[] =>
  invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => (c[1] ?? {}) as Record<string, unknown>);
const tabIdsOf = (cmd: string) => calls(cmd).map((a) => a.tabId);
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const panelById = (id: string) => dataStore.panels.find((p) => p.id === id) as PanelType;

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  runAgentAction.mockClear();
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
  const canvas = document.createElement('div');
  canvas.className = 'astral-canvas';
  document.body.appendChild(canvas);
  dispose = render(
    () => <For each={dataStore.panels.filter((p) => !p.hidden)}>{(p) => <FloatingPanel panel={p} />}</For>,
    canvas,
  );
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  setDraggingPanelId(null);
  document.body.innerHTML = '';
  globalThis.requestAnimationFrame = originals.raf;
  Element.prototype.getBoundingClientRect = originals.rect;
});

async function openPanel(url = 'https://one.test/', opts: Parameters<typeof dataStore.spawnBrowserPanel>[1] = {}): Promise<string> {
  const id = dataStore.spawnBrowserPanel(url, opts);
  await settle();
  return id;
}

describe('new tab and close', () => {
  it('the toolbar + opens a second tab: the strip appears, the new webview opens and the first is parked', async () => {
    const id = await openPanel();
    expect(tabIdsOf('browser_tab_open')).toEqual([id]);
    expect(q('[data-browser-tabstrip]')).toBeNull();
    q('[data-browser-toolbar-new-tab]')!.click();
    await settle();
    const panel = panelById(id);
    const [, second] = panelTabIds(panel);
    expect(panelTabIds(panel)).toHaveLength(2);
    expect(activeTabOf(panel)).toBe(second);
    expect(tabIdsOf('browser_tab_open')).toEqual([id, second]);
    expect(tabIdsOf('browser_tab_hide')).toContain(id);
    expect(document.querySelectorAll('[data-browser-tab]')).toHaveLength(2);
    // Only the shown tab draws its toolbar.
    expect(document.querySelectorAll('[data-browser-toolbar]')).toHaveLength(1);
    expect(q('[data-browser-toolbar-new-tab]')).toBeNull();
    expect(q('[data-browser-tab-new]')).not.toBeNull();
  });

  it('× closes one tab (its webview with it); closing the last tab closes the panel', async () => {
    const id = await openPanel();
    const second = tabs.newTab(id)!;
    await settle();
    q(`[data-browser-tab-close="${second}"]`)!.click();
    await settle();
    expect(tabIdsOf('browser_tab_close')).toEqual([second]);
    expect(panelTabIds(panelById(id))).toEqual([id]);
    expect(activeTabOf(panelById(id))).toBe(id);
    expect(q('[data-browser-tabstrip]')).toBeNull();
    tabs.closeTab(id);
    await settle();
    expect(dataStore.panels).toHaveLength(0);
    expect(tabIdsOf('browser_tab_close')).toEqual([second, id]);
  });

  it('middle-click closes a tab', async () => {
    const id = await openPanel();
    const second = tabs.newTab(id)!;
    await settle();
    q(`[data-browser-tab="${id}"]`)!.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));
    await settle();
    expect(panelTabIds(panelById(id))).toEqual([second]);
  });

  it('"Close other tabs" keeps only the chosen one', async () => {
    const id = await openPanel();
    const b = tabs.newTab(id)!;
    const c = tabs.newTab(id)!;
    await settle();
    q(`[data-browser-tab="${b}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    await settle();
    q('[data-tab-menu-item="close-others"]')!.click();
    await settle();
    expect(panelTabIds(panelById(id))).toEqual([b]);
    expect(tabIdsOf('browser_tab_close').sort()).toEqual([c, id].sort());
  });
});

describe('which webview is shown', () => {
  it('clicking a tab shows its webview and parks the other, without reopening either', async () => {
    const id = await openPanel();
    const second = tabs.newTab(id)!;
    await settle();
    invoke.mockClear();
    const tab = q(`[data-browser-tab="${id}"]`)!;
    tab.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, clientX: 5, clientY: 5 }));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true, clientX: 5, clientY: 5 }));
    await settle();
    expect(activeTabOf(panelById(id))).toBe(id);
    expect(tabIdsOf('browser_tab_set_bounds')).toContain(id);
    expect(tabIdsOf('browser_tab_hide')).toEqual([second]);
    expect(tabIdsOf('browser_tab_open')).toEqual([]);
    // The header names the shown tab.
    expect(q(`[data-browser-panel="${id}"]`)!.dataset.tabActive).toBe('true');
    expect(q(`[data-browser-panel="${second}"]`)!.dataset.tabActive).toBeUndefined();
  });

  it('a restored panel creates its hidden tabs parked off-screen, so every tab exists for list_tabs', async () => {
    dataStore.restorePanels([
      {
        ...(await (async () => {
          const id = dataStore.spawnBrowserPanel('https://a.test/', { id: 'browser-r1' });
          const p = { ...panelById(id) };
          dataStore.clear();
          return p;
        })()),
        browserTabs: [
          { id: 'browser-r1', url: 'https://a.test/' },
          { id: 'browser-r2', url: 'https://b.test/' },
        ],
        activeTabId: 'browser-r1',
      },
    ]);
    await settle();
    const opens = calls('browser_tab_open');
    expect(opens.map((o) => o.tabId).sort()).toEqual(['browser-r1', 'browser-r2']);
    const hidden = opens.find((o) => o.tabId === 'browser-r2')!;
    expect(hidden.x).toBe(-100_000);
    expect(hidden.url).toBe('https://b.test/');
  });

  it('reorders by dragging a tab along the strip, without remounting any webview', async () => {
    const id = await openPanel();
    const b = tabs.newTab(id)!;
    await settle();
    const strip = q('[role="tablist"]')!;
    boxes.set(strip, { left: 0, top: 40, width: 400, height: 32 });
    boxes.set(q(`[data-browser-tab="${id}"]`)!, { left: 0, top: 40, width: 100, height: 27 });
    boxes.set(q(`[data-browser-tab="${b}"]`)!, { left: 100, top: 40, width: 100, height: 27 });
    invoke.mockClear();
    q(`[data-browser-tab="${id}"]`)!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, clientX: 20, clientY: 50 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 190, clientY: 52 }));
    expect(q('[data-browser-tab-marker]')).not.toBeNull();
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 190, clientY: 52 }));
    await settle();
    expect(panelTabIds(panelById(id))).toEqual([b, id]);
    expect(tabIdsOf('browser_tab_open')).toEqual([]);
    expect(tabIdsOf('browser_tab_close')).toEqual([]);
  });
});

describe('grouping panels', () => {
  // A real header drag: the target is found by where the pointer is, never by mouseenter (the pointer is over
  // the dragged panel, and a page's native webview reports no HTML events). Alt turns snapping off.
  async function dropOnto(src: string, dst: string) {
    dataStore.movePanel(dst, 300, 200);
    dataStore.resizePanel(dst, 400, 300);
    dataStore.movePanel(src, 20, 20);
    await settle();
    invoke.mockClear();
    const header = q(`[data-panel-id="${src}"] [data-tour="panel-header"]`)!;
    header.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 40, clientY: 30 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 450, clientY: 320, altKey: true }));
    await new Promise((r) => setTimeout(r, 40));
    await settle();
    const overlay = q(`[data-panel-id="${dst}"] [data-drop-overlay]`);
    const hidTarget = dst.startsWith('browser') ? occlusionLog.reasonOf(dst) === 'drop' : null;
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 450, clientY: 320 }));
    await settle();
    return Object.assign(overlay ?? {}, { hidTarget }) as (HTMLElement & { hidTarget: boolean | null }) | null;
  }

  it('dropping a browser panel on another moves its tabs in and closes it, reusing the webviews', async () => {
    const a = await openPanel('https://a.test/');
    const b = await openPanel('https://b.test/');
    const overlay = await dropOnto(b, a);
    expect(overlay?.dataset.dropOverlay).toBe('group');
    expect(overlay?.textContent).toContain('Add as a tab?');
    // The target's page stepped aside so the hint could be seen.
    expect(overlay?.hidTarget).toBe(true);
    // Dropping asks first: the user may only be moving the panel.
    expect(dataStore.panels).toHaveLength(2);
    expect(q('[data-group-ask]')).not.toBeNull();
    q<HTMLButtonElement>('[data-group-ask-join]')!.click();
    await settle();
    expect(q('[data-group-ask]')).toBeNull();
    expect(dataStore.panels.map((p) => p.id)).toEqual([a]);
    expect(panelTabIds(panelById(a))).toEqual([a, b]);
    expect(activeTabOf(panelById(a))).toBe(b);
    // The moved tab was not closed nor opened again: its webview is the same one.
    // (Calls are counted from the start of the drag.)
    expect(tabIdsOf('browser_tab_close')).toEqual([]);
    expect(tabIdsOf('browser_tab_open')).toEqual([]);
    expect(browserStore.isOpen(b)).toBe(true);
    expect(runAgentAction).not.toHaveBeenCalled();
  });

  it('"Just move it" leaves both panels as they are, where they were dropped', async () => {
    const a = await openPanel('https://a.test/');
    const b = await openPanel('https://b.test/');
    await dropOnto(b, a);
    q<HTMLButtonElement>('[data-group-ask-move]')!.click();
    await settle();
    await new Promise((r) => setTimeout(r, 5));
    expect(q('[data-group-ask]')).toBeNull();
    expect(dataStore.panels.map((p) => p.id).sort()).toEqual([a, b].sort());
    expect(panelTabIds(panelById(a))).toEqual([a]);
    expect(panelById(b).x).toBeGreaterThan(20);
  });

  it('refuses to group a private panel with a normal one, and says why', async () => {
    const a = await openPanel('https://a.test/');
    const p = await openPanel('https://p.test/', { profile: { kind: 'ephemeral' } });
    const overlay = await dropOnto(p, a);
    expect(overlay?.dataset.dropOverlay).toBe('refused');
    expect(overlay?.textContent).toContain('Different profiles');
    await new Promise((r) => setTimeout(r, 5));
    expect(dataStore.panels.map((x) => x.id).sort()).toEqual([a, p].sort());
    expect(panelTabIds(panelById(a))).toEqual([a]);
    expect(runAgentAction).not.toHaveBeenCalled();
  });

  const twoDataPanels = async () => {
    const s1 = dataStore.addRawData('svc-a', { items: [{ uadp_type: 'uadp:post', id: '1', label: 'one' }] });
    const s2 = dataStore.addRawData('svc-b', { items: [{ uadp_type: 'uadp:post', id: '2', label: 'two' }] });
    await settle();
    return [s1.panelId!, s2.panelId!] as const;
  };

  it('a drop between data panels asks first, and Combine runs the AI join', async () => {
    const [a, b] = await twoDataPanels();
    const overlay = await dropOnto(a, b);
    expect(overlay?.dataset.dropOverlay).toBe('join');
    expect(q('[data-ai-ask]')).not.toBeNull();
    expect(q('[data-ai-ask]')!.textContent).toContain('Combine these panels with AI?');
    expect(runAgentAction).not.toHaveBeenCalled();
    q<HTMLButtonElement>('[data-ai-ask-combine]')!.click();
    await settle();
    expect(q('[data-ai-ask]')).toBeNull();
    expect(runAgentAction).toHaveBeenCalledWith('join', expect.any(Array));
  });

  it('"Just move it" on the AI question runs no join', async () => {
    const [a, b] = await twoDataPanels();
    await dropOnto(a, b);
    q<HTMLButtonElement>('[data-ai-ask-move]')!.click();
    await settle();
    expect(q('[data-ai-ask]')).toBeNull();
    expect(runAgentAction).not.toHaveBeenCalled();
    expect(dataStore.panels.some((p) => p.id === a)).toBe(true);
  });

  it('a browser panel dropped on a data panel is only a move: no overlay, no question, no join', async () => {
    const [, d] = await twoDataPanels();
    const b = await openPanel('https://b.test/');
    const overlay = await dropOnto(b, d);
    expect(overlay?.dataset?.dropOverlay).toBeUndefined();
    expect(q('[data-ai-ask]')).toBeNull();
    expect(q('[data-group-ask]')).toBeNull();
    expect(runAgentAction).not.toHaveBeenCalled();
  });

  it('a data panel dropped on a browser panel is only a move too', async () => {
    const [d] = await twoDataPanels();
    const b = await openPanel('https://b.test/');
    await dropOnto(d, b);
    expect(q('[data-ai-ask]')).toBeNull();
    expect(runAgentAction).not.toHaveBeenCalled();
  });
});

describe('splitting a tab out', () => {
  it('dragging a tab out of the strip gives it its own panel at the drop point, without reloading', async () => {
    const id = await openPanel();
    const b = tabs.newTab(id)!;
    await settle();
    boxes.set(q('[data-browser-tabstrip]')!.querySelector('[role="tablist"]')!, { left: 0, top: 40, width: 400, height: 32 });
    invoke.mockClear();
    q(`[data-browser-tab="${b}"]`)!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, clientX: 150, clientY: 50 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 260 }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 260 }));
    await settle();
    expect(dataStore.panels).toHaveLength(2);
    const split = dataStore.panels.find((p) => p.id !== id)!;
    expect(split.id).toBe(b);
    expect(panelTabIds(split)).toEqual([b]);
    expect(panelTabIds(panelById(id))).toEqual([id]);
    expect(tabIdsOf('browser_tab_open')).toEqual([]);
    expect(tabIdsOf('browser_tab_close')).toEqual([]);
    expect(tabIdsOf('browser_tab_set_bounds')).toContain(b);
  });

  it('"Move to new panel" splits the tab; a panel that uses the tab id keeps its own id', async () => {
    const id = await openPanel();
    const b = tabs.newTab(id)!;
    await settle();
    q(`[data-browser-tab="${id}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }));
    await settle();
    q('[data-tab-menu-item="split"]')!.click();
    await settle();
    expect(dataStore.panels).toHaveLength(2);
    expect(panelTabIds(panelById(id))).toEqual([b]);
    const moved = tabs.panelOfTab(id)!;
    expect(moved.id).not.toBe(id);
    expect(panelTabIds(moved)).toEqual([id]);
    expect(tabIdsOf('browser_tab_close')).toEqual([]);
  });
});

describe('private panels', () => {
  it('a new tab in a private panel is private too, and keeps the violet look', async () => {
    const id = await openPanel('https://p.test/', { profile: { kind: 'ephemeral' } });
    const second = tabs.newTab(id)!;
    await settle();
    const open = calls('browser_tab_open').find((o) => o.tabId === second)!;
    expect(open.profile).toEqual({ kind: 'ephemeral' });
    expect(q('[data-private-panel="true"]')).not.toBeNull();
    expect(q(`[data-browser-panel="${second}"] [data-private-address-icon]`)).not.toBeNull();
  });
});

describe('session restore', () => {
  it('round-trips a panel with tabs and its shown tab; a private one is left out', async () => {
    const id = await openPanel('https://a.test/');
    const b = tabs.newTab(id, 'https://b.test/')!;
    tabs.activateTab(id);
    await openPanel('https://p.test/', { profile: { kind: 'ephemeral' } });
    const snap = buildWorkspaceSnapshot(dataStore.panels, dataStore.nextZ, { currentUrl: (t) => browserStore.currentUrl(t) });
    const saved = JSON.parse(JSON.stringify(snap));
    dataStore.clear();
    await settle();
    dataStore.restorePanels(saved.panels, saved.nextZ);
    await settle();
    expect(dataStore.panels.map((p) => p.id)).toEqual([id]);
    expect(panelTabIds(panelById(id))).toEqual([id, b]);
    expect(activeTabOf(panelById(id))).toBe(id);
  });

  it('an old one-tab session restores as one tab named like the panel', async () => {
    dataStore.restorePanels([
      { id: 'browser-old', serviceId: 'browser', title: 'Browser', items: [], viewMode: 'list', hints: {}, x: 0, y: 0, width: 600, height: 400, minimized: false, zIndex: 1, kind: 'browser', browserUrl: 'https://old.test/' },
    ]);
    await settle();
    const p = panelById('browser-old');
    expect(p.browserTabs).toBeUndefined();
    expect(panelTabIds(p)).toEqual(['browser-old']);
    expect(calls('browser_tab_open')[0]).toMatchObject({ tabId: 'browser-old', url: 'https://old.test/' });
  });
});

describe('agents (MCP)', () => {
  it('activate_tab on a hidden tab of a panel shows it; close_tab closes only that tab', async () => {
    const id = await openPanel();
    const b = tabs.newTab(id)!;
    await settle();
    expect(handleActivateTab({ tabId: id })).toBe(true);
    await settle();
    expect(activeTabOf(panelById(id))).toBe(id);
    expect(handleCloseTab({ tabId: b })).toBe(true);
    await settle();
    expect(panelTabIds(panelById(id))).toEqual([id]);
    expect(tabIdsOf('browser_tab_close')).toContain(b);
  });
});

describe('keyboard', () => {
  // The tab keys are Cmd on macOS and Ctrl elsewhere; these tests use the Mac set.
  const realPlatform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
  beforeEach(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true }));
  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>).platform;
    if (realPlatform) Object.defineProperty(Navigator.prototype, 'platform', realPlatform);
  });
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    return tabs.handleTabShortcut(e);
  };

  it('Cmd+T opens a tab in the focused browser panel, Cmd+Shift+] / [ and Ctrl+Tab switch, Cmd+W closes', async () => {
    const id = await openPanel();
    focusPanel(id);
    expect(press('t', { metaKey: true })).toBe(true);
    await settle();
    const [, b] = panelTabIds(panelById(id));
    expect(activeTabOf(panelById(id))).toBe(b);
    press('}', { metaKey: true, shiftKey: true, code: 'BracketRight' });
    expect(activeTabOf(panelById(id))).toBe(id);
    press('{', { metaKey: true, shiftKey: true, code: 'BracketLeft' });
    expect(activeTabOf(panelById(id))).toBe(b);
    press('Tab', { ctrlKey: true });
    expect(activeTabOf(panelById(id))).toBe(id);
    expect(press('w', { metaKey: true })).toBe(true);
    await settle();
    expect(panelTabIds(panelById(id))).toEqual([b]);
  });

  it('the native menu (macOS) closes the shown tab, not the window, and one press on both routes acts once', async () => {
    expect(tabs.menuTabAction('close')).toEqual({ kind: 'close' });
    expect(tabs.menuTabAction('next')).toEqual({ kind: 'cycle', step: 1 });
    expect(tabs.menuTabAction('quit')).toBeNull();
    const id = await openPanel();
    focusPanel(id);
    press('t', { metaKey: true });
    await settle();
    press('t', { metaKey: true });
    await settle();
    expect(panelTabIds(panelById(id))).toHaveLength(3);
    await new Promise((r) => setTimeout(r, 100));
    // The menu item and the keydown of the same press: one tab closes.
    expect(tabs.applyTabShortcut({ kind: 'close' }, 'menu')).toBe(true);
    expect(press('w', { metaKey: true })).toBe(true);
    await settle();
    expect(panelTabIds(panelById(id))).toHaveLength(2);
  });

  it('Cmd+T with no browser panel focused opens a new browser panel, as before', async () => {
    expect(press('t', { metaKey: true })).toBe(true);
    await settle();
    expect(dataStore.panels).toHaveLength(1);
    expect(dataStore.panels[0].kind).toBe('browser');
  });
});
