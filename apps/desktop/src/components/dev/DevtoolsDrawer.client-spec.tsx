// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * DevTools drawer (#16), rendered for real inside a browser panel body
 * against a mocked backend and the fixtures in `lib/devtools.fixtures.ts`.
 *
 * Pins: the toolbar's `<>` button opens Astral's drawer, Developer mode or
 * not (local-only capture when off; the system inspector only from inside
 * the drawer); MCP hints in "Ask AI" only for a tab an agent can reach; the
 * drawer is a flex sibling after the webview placeholder's wrapper, never an
 * overlay; history across a
 * reload shows one separator per navigation; a pending request completed later
 * is one row; filters; the detail tabs; cURL and "Ask AI"; the console's
 * grouped counts, stack and per-error "Ask AI"; tab error badges and keyboard
 * tab navigation; "preserve on reload" off; 1000 requests render a window,
 * not 1000 rows.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    handlers.set(event, handler);
    return () => handlers.delete(event);
  }),
}));

const { BrowserPanelBody } = await import('../browser/BrowserPanelBody');
const { isDevtoolsShortcut } = await import('./DevtoolsDrawer');
const activity = await import('../../store/devtools-activity');
const dev = await import('../../store/devmcp');
const { setLanguage } = await import('../../store/language');
const { t } = await import('../../i18n');
const fx = await import('../../lib/devtools.fixtures');
import type { DevMcpStatus, NetRequest } from '../../lib/commands';

const TAB = fx.DT_TAB;
const RECT = { x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 };

const status = (enabled = true): DevMcpStatus => ({
  settings: {
    enabled,
    scope: 'shared',
    groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, passwordFields: false },
    slowApiMs: 1000,
  },
  listening: true,
  platformSupported: true,
  connectCommand: 'x',
  clients: [],
  sharedTabs: [],
});

let requests: NetRequest[];
let dispose: (() => void) | undefined;
let stopBridge: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const writeText = vi.fn(async (_text: string) => {});

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const qa = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const emit = (payload: unknown) => handlers.get('devtools:activity')!({ payload });
const reqIds = () => qa('[data-devtools-req]').map((e) => e.dataset.devtoolsReq);

function mount(): void {
  dispose = render(() => <BrowserPanelBody panelId={TAB} initialUrl="https://shop.example.com/orders/42" minimized={false} onResizeStart={() => {}} />, host);
}

async function openDrawer(): Promise<void> {
  q<HTMLButtonElement>(`[data-devtools-button="${TAB}"]`)!.click();
  await settle();
}

beforeEach(() => {
  setLanguage('es');
  handlers.clear();
  requests = fx.ALL_REQUESTS;
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    switch (cmd) {
      case 'devtools_network_list':
        return Promise.resolve({ requests, lastSeq: 41 });
      case 'devtools_console_list':
        return Promise.resolve({ entries: fx.ALL_ENTRIES, lastSeq: 26 });
      case 'devtools_navigations_list':
        return Promise.resolve(fx.ALL_NAVS);
      default:
        return Promise.resolve(null);
    }
  });
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  dev.resetDevMcpForTests();
  dev.applyDevMcpStatus(status(true));
  activity.resetDevtoolsActivityForTests();
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...RECT, toJSON: () => RECT } as unknown as DOMRect;
  };
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  stopBridge?.();
  stopBridge = undefined;
  dispose?.();
  dispose = undefined;
  host.remove();
  globalThis.requestAnimationFrame = originalRaf;
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('entry points', () => {
  it('the <> toolbar button opens the Astral drawer even with Developer mode off', async () => {
    dev.applyDevMcpStatus(status(false));
    mount();
    // One inspector button in the toolbar: ours. No separate native one.
    expect(qa('[data-devtools-button]')).toHaveLength(1);
    expect(q('button[aria-label="DevTools"]')).toBeNull();
    const btn = q<HTMLButtonElement>(`[data-devtools-button="${TAB}"]`)!;
    expect(btn.title).toMatch(/^Herramientas de desarrollo \((⌥⌘I|Ctrl\+Alt\+I)\)$/);
    await openDrawer();
    expect(q(`[data-devtools-drawer="${TAB}"]`)).not.toBeNull();
    expect(q('[data-devtools-devmode-off]')).not.toBeNull();
    expect(calls('browser_tab_toggle_devtools')).toHaveLength(0);
  });

  it('opens a drawer that sits under the page, in the flow, and watches the tab', async () => {
    mount();
    expect(q('[data-devtools-drawer]')).toBeNull();
    await openDrawer();
    const drawer = q(`[data-devtools-drawer="${TAB}"]`)!;
    expect(drawer).not.toBeNull();
    expect(getComputedStyle(drawer).position).not.toBe('fixed');
    expect(getComputedStyle(drawer).position).not.toBe('absolute');
    // The page wrapper (which holds the webview placeholder) comes right before it.
    const page = drawer.previousElementSibling as HTMLElement;
    expect(page.querySelector(`[aria-label="${t('panel.resize')}"]`)).not.toBeNull();
    expect(drawer.nextElementSibling).toBeNull();
    expect(q(`[data-devtools-button="${TAB}"]`)!.getAttribute('aria-pressed')).toBe('true');
    expect(calls('devtools_watch')[0]).toEqual(['devtools_watch', { tabId: TAB, on: true }]);

    expect(q('[data-devtools-devmode-off]')).toBeNull();
    expect(q('[data-devtools-native]')!.textContent).toMatch(/Abrir (Web Inspector de Safari|inspector nativo)/);
    q<HTMLButtonElement>('[data-devtools-native]')!.click();
    await settle();
    expect(calls('browser_tab_toggle_devtools')).toEqual([['browser_tab_toggle_devtools', { tabId: TAB }]]);

    q<HTMLButtonElement>('[data-devtools-close]')!.click();
    await settle();
    expect(q('[data-devtools-drawer]')).toBeNull();
    expect(calls('devtools_watch').at(-1)).toEqual(['devtools_watch', { tabId: TAB, on: false }]);
  });

  it('recognises ⌥⌘I / Ctrl+Alt+I by physical key', () => {
    const ev = (p: Partial<KeyboardEvent>) => ({ code: 'KeyI', key: 'ˆ', altKey: true, metaKey: false, ctrlKey: false, shiftKey: false, ...p });
    expect(isDevtoolsShortcut(ev({ ctrlKey: true }))).toBe(true);
    expect(isDevtoolsShortcut(ev({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isDevtoolsShortcut(ev({ altKey: false, ctrlKey: true }))).toBe(false);
    expect(isDevtoolsShortcut(ev({ code: 'KeyJ', key: 'j', ctrlKey: true }))).toBe(false);
  });
});

describe('network', () => {
  it('shows history across reloads with a separator per navigation', async () => {
    mount();
    await openDrawer();
    const seps = qa('[data-devtools-nav]');
    expect(seps.map((s) => s.dataset.navKind)).toEqual(['load', 'reload', 'spa']);
    expect(seps[1].textContent).toMatch(/^Página recargada · \d\d:\d\d:\d\d · \/orders\/42$/);
    expect(reqIds()).toEqual(['r-doc-1', 'r-js-1', 'r-css-1', 'r-img-1', 'r-font-1', 'r-order-1', 'r-pay-1', 'r-doc-2', 'r-order-2', 'r-cors-2', 'r-receipt-3']);
    expect(q('[data-devtools-req="r-pay-1"]')!.dataset.tone).toBe('error');
    expect(q('[data-devtools-req="r-cors-2"] [data-devtools-req-status]')!.textContent).toBe('(falló)');
    expect(q('[data-devtools-tab-badge="network"]')!.textContent).toBe('3');
    expect(q('[data-devtools-tab-badge="console"]')!.textContent).toBe('2');
  });

  it('a pending request completed later stays one row', async () => {
    requests = [fx.DOC_2];
    stopBridge = activity.installDevtoolsActivityBridge();
    mount();
    await openDrawer();
    emit({ tabId: TAB, requests: [fx.ORDER_2_PENDING] });
    await settle();
    expect(q('[data-devtools-req="r-order-2"]')!.dataset.pending).toBe('true');
    expect(q('[data-devtools-req="r-order-2"] [data-devtools-req-status]')!.textContent).toBe('(pendiente)');
    emit({ tabId: TAB, requests: [fx.ORDER_2_DONE] });
    await settle();
    expect(qa('[data-devtools-req="r-order-2"]')).toHaveLength(1);
    expect(q('[data-devtools-req="r-order-2"]')!.dataset.pending).toBeUndefined();
    expect(q('[data-devtools-req="r-order-2"] [data-devtools-req-time]')!.textContent).toBe('2,5 s');
  });

  it('filters by errors, slowness, type and text', async () => {
    mount();
    await openDrawer();
    q<HTMLButtonElement>('[data-devtools-net-errors]')!.click();
    expect(reqIds()).toEqual(['r-pay-1', 'r-cors-2', 'r-receipt-3']);
    q<HTMLButtonElement>('[data-devtools-net-errors]')!.click();
    q<HTMLButtonElement>('[data-devtools-net-slow]')!.click();
    expect(reqIds()).toEqual(['r-order-2']);
    q<HTMLButtonElement>('[data-devtools-net-slow]')!.click();
    q<HTMLButtonElement>('[data-devtools-net-type="css"]')!.click();
    expect(reqIds()).toEqual(['r-css-1']);
    q<HTMLButtonElement>('[data-devtools-net-type="all"]')!.click();
    const input = q<HTMLInputElement>('[data-devtools-net-filter]')!;
    input.value = 'receipt';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    expect(reqIds()).toEqual(['r-receipt-3']);
    expect(q('[data-devtools-net-count]')!.textContent).toBe('1 de 11 peticiones');
    // Separators stay so the user still sees where reloads happened.
    expect(qa('[data-devtools-nav]')).toHaveLength(3);
  });

  it('with "preserve on reload" off, shows only the latest navigation', async () => {
    mount();
    await openDrawer();
    const box = q<HTMLInputElement>('[data-devtools-preserve]')!;
    expect(box.checked).toBe(true);
    box.click();
    expect(qa('[data-devtools-nav]').map((s) => s.dataset.navKind)).toEqual(['spa']);
    expect(reqIds()).toEqual(['r-receipt-3']);
    box.click();
    expect(qa('[data-devtools-nav]')).toHaveLength(3);
  });

  it('opens a detail pane with headers, response, timing and initiator', async () => {
    mount();
    await openDrawer();
    q('[data-devtools-req="r-pay-1"]')!.click();
    const detail = q('[data-devtools-detail="r-pay-1"]')!;
    expect(detail).not.toBeNull();
    expect(q('[data-devtools-req="r-pay-1"]')!.getAttribute('aria-selected')).toBe('true');
    const reqHeaders = q('[data-devtools-headers="request"]')!.textContent!;
    expect(reqHeaders).toContain('content-type');
    expect(reqHeaders).toContain('oculto');
    expect(reqHeaders).not.toContain('[redacted]');
    expect(q('[data-devtools-request-body]')!.textContent).toContain('"last4": "4242"');

    const tabs = qa('[data-devtools-detail] [role="tab"]');
    expect(tabs.map((x) => x.textContent)).toEqual(['Cabeceras', 'Respuesta', 'Tiempos', 'Origen']);
    tabs[1].click();
    expect(q('[data-devtools-response-body]')!.textContent).toContain('"error": "PaymentError"');
    tabs[2].click();
    expect(q('[data-devtools-server-timing]')!.textContent).toContain('db');
    expect(q('[data-devtools-phases]')!.textContent).toContain('Espera (TTFB)');
    tabs[3].click();
    expect(q('[data-devtools-origin-action]')!.textContent).toContain('tras click en «Pagar»');
    expect(q('[data-devtools-origin-initiator]')!.textContent).toContain('index-4f2a9c.js:1:88412');

    q<HTMLButtonElement>('[data-devtools-curl]')!.click();
    await settle();
    expect(writeText.mock.calls[0][0]).toMatch(/^curl 'https:\/\/shop\.example\.com\/api\/orders\/42\/pay'/);
    expect(q('[data-devtools-note]')!.textContent).toBe('Copiado');

    const asked: string[] = [];
    const onAsk = (e: Event) => asked.push((e as CustomEvent<{ text: string }>).detail.text);
    window.addEventListener('astral:submit-query', onAsk);
    // Developer mode on but the tab not shared (scope 'shared'): no agent can
    // read it, so the prompt names no MCP calls.
    q<HTMLButtonElement>('[data-devtools-ask-request]')!.click();
    // Shared with AI: now it does.
    dev.applyDevMcpStatus({ ...status(true), sharedTabs: [TAB] });
    q<HTMLButtonElement>('[data-devtools-ask-request]')!.click();
    window.removeEventListener('astral:submit-query', onAsk);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toMatch(/^¿Por qué falla POST \/api\/orders\/42\/pay en esta página\?/);
    expect(asked[0]).not.toMatch(/authorization|cookie/i);
    expect(asked[0]).not.toContain('MCP');
    expect(asked[1]).not.toMatch(/authorization|cookie/i);
    expect(asked[1]).toContain(`pestaña "${TAB}", petición seq 9 (id r-pay-1)`);
    expect(asked[1]).toContain('`error_detail({"tabId":"browser-1","id":"3fa2c19b0d4e5f60"})`');
    expect(asked[1]).toContain('`network_requests({"tabId":"browser-1","id":"r-pay-1",');

    q<HTMLButtonElement>('[data-devtools-detail-close]')!.click();
    expect(q('[data-devtools-detail]')).toBeNull();
  });

  it('moves the selection with the arrow keys and closes it with Escape', async () => {
    mount();
    await openDrawer();
    const list = q('[data-devtools-net-list]')!;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(q('[data-devtools-detail]')!.dataset.devtoolsDetail).toBe('r-doc-1');
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(q('[data-devtools-detail]')!.dataset.devtoolsDetail).toBe('r-js-1');
    expect(list.getAttribute('aria-activedescendant')).toBe(`devtools-${TAB}-req-r-js-1`);
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(q('[data-devtools-detail]')).toBeNull();
  });

  it('renders a window of rows for 1000 requests', async () => {
    requests = fx.manyRequests(1000);
    mount();
    await openDrawer();
    const list = q('[data-devtools-net-list]')!;
    expect(list.dataset.rowCount).toBe(String(1000 + 3));
    expect(qa('[data-devtools-req]').length).toBeLessThan(80);
    expect(q('[data-devtools-net-count]')!.textContent).toBe('1000 de 1000 peticiones');
  });
});

describe('console', () => {
  async function openConsole() {
    mount();
    await openDrawer();
    const tab = q<HTMLButtonElement>('[data-devtools-tab="network"]')!;
    tab.focus();
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await settle();
  }

  it('is reached with the keyboard and lists entries with separators and grouped repeats', async () => {
    await openConsole();
    expect(q('[data-devtools-tab="console"]')!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(q('[data-devtools-tab="console"]'));
    expect(qa('[data-devtools-console-list] [data-devtools-nav]').map((s) => s.dataset.navKind)).toEqual(['load', 'reload', 'spa']);
    const poll = q('[data-devtools-entry="12"]')!;
    expect(poll.querySelector('[data-devtools-entry-count]')!.textContent).toBe('3');
    expect(q('[data-devtools-entry="13"]')).toBeNull();
    const err = q('[data-devtools-entry="11"]')!;
    expect(err.querySelector('[data-devtools-entry-source]')!.textContent).toBe('index-4f2a9c.js:1');
    expect(err.querySelector('[data-devtools-entry-stack]')).not.toBeNull();
    expect(q('[data-devtools-level-count]')!.textContent).toBe('8');
  });

  it('filters by level and asks the AI about one error', async () => {
    // Scope 'browser': every browser tab is reachable, no share needed.
    dev.applyDevMcpStatus({ ...status(true), settings: { ...status(true).settings, scope: 'browser' } });
    await openConsole();
    q<HTMLButtonElement>('[data-devtools-console-level="error"]')!.click();
    expect(qa('[data-devtools-entry]').map((e) => e.dataset.level)).toEqual(['error', 'error']);
    const asked: string[] = [];
    const onAsk = (e: Event) => asked.push((e as CustomEvent<{ text: string }>).detail.text);
    window.addEventListener('astral:submit-query', onAsk);
    q<HTMLButtonElement>('[data-devtools-entry="26"] [data-devtools-ask-entry]')!.click();
    window.removeEventListener('astral:submit-query', onAsk);
    expect(asked[0]).toMatch(/^¿Por qué aparece este error en la consola de la página\?/);
    expect(asked[0]).toContain('Página recargada');
    expect(asked[0]).toContain('at showReceipt');
    expect(asked[0]).toContain('`console_messages({"tabId":"browser-1","seq":26,"verbose":true})`');
    expect(asked[0]).toContain('`error_detail({"tabId":"browser-1","id":"9c41d07e2ab35f18"})`');
  });

  it('clears the console through Rust', async () => {
    await openConsole();
    q<HTMLButtonElement>('[data-devtools-console-clear]')!.click();
    await settle();
    expect(calls('devtools_activity_clear')).toEqual([['devtools_activity_clear', { tabId: TAB, what: 'console' }]]);
    expect(q('[data-devtools-console-empty]')).not.toBeNull();
  });
});
