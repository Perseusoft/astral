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
 * not 1000 rows. And the UX pass: Problems first (Error Inbox cards, from
 * Rust's inbox or the drawer's own capture) that jump to their row; the
 * network summary bar, status pills, inline actions and duration tones;
 * folded empty navigations and empty states; richer console rows; the AI
 * strip (share switch, ask / copy a summary of the whole tab). And #33: the
 * request timing breakdown (stacked phases, the Timing-Allow-Origin note) and
 * the Performance tab (vitals with unsupported / pending states, hints,
 * timeline, weight, the page's recent loads, previous documents, clear).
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
const errorsStore = await import('../../store/devtools-errors');
const dev = await import('../../store/devmcp');
const { setLanguage } = await import('../../store/language');
const requestsStore = await import('../../store/requests');
const { dataStore } = await import('../../store/data');
const { t } = await import('../../i18n');
const fx = await import('../../lib/devtools.fixtures');
import type { ConsoleEntry, DevMcpStatus, ErrorGroup, NetRequest, PerfRecord } from '../../lib/commands';

const TAB = fx.DT_TAB;
const RECT = { x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 };

const status = (enabled = true): DevMcpStatus => ({
  settings: {
    enabled,
    scope: 'shared',
    groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false },
    slowApiMs: 1000,
  },
  listening: true,
  platformSupported: true,
  connectCommand: 'x',
  clients: [],
  sharedTabs: [],
});

let requests: NetRequest[];
let entries: ConsoleEntry[];
let inboxGroups: ErrorGroup[] | null;
let perf: PerfRecord[];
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

async function openTab(key: 'issues' | 'network' | 'console' | 'perf'): Promise<void> {
  q<HTMLButtonElement>(`[data-devtools-tab="${key}"]`)!.click();
  await settle();
}

beforeEach(async () => {
  await (await import('../../i18n')).loadLocale('es');
  setLanguage('es');
  handlers.clear();
  requests = fx.ALL_REQUESTS;
  entries = fx.ALL_ENTRIES;
  inboxGroups = null;
  perf = [];
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    switch (cmd) {
      case 'devtools_network_list':
        return Promise.resolve({ requests, lastSeq: 41 });
      case 'devtools_console_list':
        return Promise.resolve({ entries, lastSeq: 26 });
      case 'devtools_errors_list':
        return Promise.resolve(inboxGroups ? { tabId: TAB, groups: inboxGroups, nextSeq: 31 } : null);
      case 'devtools_navigations_list':
        return Promise.resolve(fx.ALL_NAVS);
      case 'devtools_perf_list':
        return Promise.resolve({ records: perf, lastSeq: 41 });
      case 'devtools_perf_history':
        return Promise.resolve(fx.PERF_HISTORY);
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
  errorsStore.resetDevtoolsErrorsForTests();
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

  it('the drawer Tests button opens Settings on the Developer tab when the mode is off', async () => {
    const { OPEN_SETTINGS_EVENT } = await import('../../lib/tour-steps');
    await (await import('../../i18n')).loadLocale('en');
    setLanguage('en');
    dev.applyDevMcpStatus(status(false));
    mount();
    await openDrawer();
    const events: unknown[] = [];
    const onSettings = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener(OPEN_SETTINGS_EVENT, onSettings);
    const btn = q<HTMLButtonElement>('[data-devtools-tests]')!;
    expect(btn.title).toBe('Turn on Developer mode to use tests');
    expect(btn.textContent).toContain('Turn on Developer mode to use tests');
    btn.click();
    window.removeEventListener(OPEN_SETTINGS_EVENT, onSettings);
    expect(events).toEqual([{ tab: 'developer' }]);
  });

  it('the drawer Tests button keeps its Tests label and tooltip when the mode is on', async () => {
    await (await import('../../i18n')).loadLocale('en');
    setLanguage('en');
    dev.applyDevMcpStatus(status(true));
    mount();
    await openDrawer();
    const btn = q<HTMLButtonElement>('[data-devtools-tests]')!;
    expect(btn.dataset.devtoolsTestsMode).toBe('on');
    expect(btn.title).toBe(t('tests.open_panel'));
    expect(btn.textContent).toContain(t('tests.title'));
    expect(btn.textContent).not.toContain('Developer mode');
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
    await openTab('network');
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
    await openTab('network');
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
    await openTab('network');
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
    // The two navigations with nothing under the filter fold into one line;
    // the one that has a match keeps its separator.
    expect(qa('[data-devtools-nav]').map((x) => x.dataset.navKind)).toEqual(['spa']);
    const gap = q('[data-devtools-nav-gap]')!;
    expect(gap.dataset.devtoolsNavGap).toBe('2');
    expect(gap.textContent).toMatch(/^2 navegaciones sin peticiones · última \d\d:\d\d:\d\d$/);
    // Nothing matches: an empty state with a way out, no bare separators.
    input.value = 'nothing-matches-this';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    expect(qa('[data-devtools-nav], [data-devtools-nav-gap]')).toHaveLength(0);
    q<HTMLButtonElement>('[data-devtools-net-empty-filter] [data-devtools-empty-action]')!.click();
    expect(reqIds()).toHaveLength(11);
  });

  it('with "preserve on reload" off, shows only the latest navigation', async () => {
    mount();
    await openDrawer();
    await openTab('network');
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
    await openTab('network');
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

  it('"Save as request" sends the redacted request and opens the Requests panel with the draft', async () => {
    // What Rust returns for this row: the redacted authorization became a variable, the URL a {{baseUrl}} path.
    const imported = {
      request: {
        version: 1, name: 'POST /api/orders/42/pay', method: 'POST', url: '{{baseUrl}}/api/orders/42/pay',
        headers: { authorization: '{{authToken}}', 'content-type': 'application/json' }, body: { type: 'json', json: { method: 'card' } },
      },
      variables: [{ name: 'authToken', hint: 'define authToken in Variables' }],
      missing: [], notes: [], project: '/work/shop', env: 'local',
    };
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation((cmd: string, args: unknown) => {
      if (cmd === 'requests_from_net') return Promise.resolve(imported);
      if (cmd === 'requests_projects') return Promise.resolve([{ root: '/work/shop', name: 'shop', defaultEnv: 'local', envs: [{ name: 'local', baseUrl: 'http://127.0.0.1:4555', origin: 'http://127.0.0.1:4555', protected: false }], vars: [], envVars: {} }]);
      return base(cmd, args);
    });
    requestsStore.resetRequestsForTests();
    dataStore.clear();
    mount();
    await openDrawer();
    await openTab('network');
    q('[data-devtools-req="r-pay-1"]')!.click();
    q<HTMLButtonElement>('[data-devtools-save-request]')!.click();
    await settle();
    const sent = calls('requests_from_net')[0][1] as { args: { method: string; url: string; requestHeaders: string[][]; requestBodyPreview: string } };
    expect(sent.args.method).toBe('POST');
    expect(sent.args.requestHeaders).toContainEqual(['authorization', '[redacted]']);
    expect(JSON.stringify(sent)).not.toMatch(/Bearer/);
    expect(dataStore.panels.some((p) => p.kind === 'requests')).toBe(true);
    expect(requestsStore.requestsDraft().headers.find((h) => h.key === 'authorization')?.value).toBe('{{authToken}}');
    expect(requestsStore.requestsDraft().url).toBe('{{baseUrl}}/api/orders/42/pay');
    expect(requestsStore.requestsImported()?.variables[0].name).toBe('authToken');
    expect(requestsStore.requestsEnv()).toBe('local');
  });

  it('has no "Save as request" button while Developer mode is off', async () => {
    dev.applyDevMcpStatus(status(false));
    mount();
    await openDrawer();
    await openTab('network');
    q('[data-devtools-req="r-pay-1"]')!.click();
    expect(q('[data-devtools-curl]')).not.toBeNull();
    expect(q('[data-devtools-save-request]')).toBeNull();
  });

  it('moves the selection with the arrow keys and closes it with Escape', async () => {
    mount();
    await openDrawer();
    await openTab('network');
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
    await openTab('network');
    const list = q('[data-devtools-net-list]')!;
    // 1000 rows, the first navigation's separator, and the two empty ones folded into one line.
    expect(list.dataset.rowCount).toBe(String(1000 + 2));
    expect(qa('[data-devtools-req]').length).toBeLessThan(80);
    expect(q('[data-devtools-net-count]')!.textContent).toBe('1000 peticiones');
  });
});

describe('console', () => {
  async function openConsole() {
    mount();
    await openDrawer();
    await openTab('network');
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

const submitted = () => {
  const asked: string[] = [];
  const on = (e: Event) => asked.push((e as CustomEvent<{ text: string }>).detail.text);
  window.addEventListener('astral:submit-query', on);
  return { asked, stop: () => window.removeEventListener('astral:submit-query', on) };
};

describe('problems', () => {
  it('opens on Problems, built from the drawer capture when the inbox is off', async () => {
    dev.applyDevMcpStatus(status(false));
    mount();
    await openDrawer();
    expect(q('[data-devtools-tab="issues"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-devtools-tab-badge="issues"]')!.textContent).toBe('5');
    expect(q('[data-devtools-issues]')!.dataset.devtoolsIssues).toBe('local');
    expect(q('[data-devtools-issues-local]')).not.toBeNull();
    expect(q('[data-devtools-issues-count]')!.textContent).toBe('5 problemas');
    expect(qa('[data-error-group]')).toHaveLength(5);
    // The newest card starts open.
    expect(qa('[data-error-details]')).toHaveLength(1);

    const pay = q('[data-error-group="local:req:r-pay-1"]')!;
    expect(pay.querySelector('[data-error-title]')!.textContent).toBe('POST /api/orders/42/pay → 500');
    expect(pay.querySelector('[data-error-subtitle]')!.textContent).toBe('Internal Server Error');
    expect(pay.querySelector('[data-error-action]')!.textContent).toContain('tras click en «Pagar»');
    expect(pay.querySelector('[data-error-facts-duration]')!.textContent).toBe('812 ms');

    pay.querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    expect(pay.querySelector('[data-error-reveal]')!.textContent).toBe('Ver en Red');
    pay.querySelector<HTMLButtonElement>('[data-error-reveal]')!.click();
    await settle();
    expect(q('[data-devtools-tab="network"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-devtools-detail]')!.dataset.devtoolsDetail).toBe('r-pay-1');
  });

  it('jumps from a console card to its row, flashed', async () => {
    dev.applyDevMcpStatus(status(false));
    mount();
    await openDrawer();
    const card = q('[data-error-group="local:con:26"]')!;
    card.querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    card.querySelector<HTMLButtonElement>('[data-error-reveal]')!.click();
    await settle();
    expect(q('[data-devtools-tab="console"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-devtools-entry="26"]')!.dataset.flash).toBe('true');
  });

  it("uses Rust's Error Inbox while Developer mode is on, and marks it seen", async () => {
    inboxGroups = fx.INBOX_GROUPS;
    dev.applyDevMcpStatus({ ...status(true), sharedTabs: [TAB] });
    mount();
    await openDrawer();
    expect(q('[data-devtools-issues]')!.dataset.devtoolsIssues).toBe('inbox');
    expect(q('[data-devtools-tab-badge="issues"]')!.textContent).toBe('2');
    expect(calls('devtools_errors_mark_seen').length).toBeGreaterThan(0);
    // Newest first, and open: the source-mapped location with its code.
    const first = qa('[data-error-group]')[0];
    expect(first.dataset.errorGroup).toBe(fx.INBOX_TYPE_ERROR.id);
    expect(first.querySelector('[data-error-facts-source]')!.textContent).toBe('OrderPage.tsx:57');
    expect(first.querySelector<HTMLElement>('[data-snippet-line="57"]')!.dataset.hit).toBe('true');
    expect(first.querySelector('[data-error-reveal]')!.textContent).toBe('Ver en Consola');

    const s = submitted();
    first.querySelector<HTMLButtonElement>('[data-error-ask]')!.click();
    q<HTMLButtonElement>('[data-devtools-issues-ask]')!.click();
    s.stop();
    expect(s.asked[0]).toContain("TypeError: Cannot read properties of null (reading 'id')");
    expect(s.asked[0]).toContain('`error_detail({"tabId":"browser-1","id":"9c41d07e2ab35f18"})`');
    expect(s.asked[1]).toContain('`error_detail({"tabId":"browser-1","id":"3fa2c19b0d4e5f60"})`');
    expect(s.asked[1]).not.toMatch(/authorization|cookie/i);

    q<HTMLButtonElement>('[data-devtools-issues-copy]')!.click();
    await settle();
    expect(writeText.mock.calls[0][0]).toContain('POST /api/orders/42/pay');
    q<HTMLButtonElement>('[data-devtools-issues-clear]')!.click();
    await settle();
    expect(calls('devtools_errors_clear')).toEqual([['devtools_errors_clear', { tabId: TAB }]]);
  });

  it('says so, positively, when nothing is wrong', async () => {
    requests = [fx.DOC_1, fx.JS_1];
    entries = [fx.LOG_BOOT];
    mount();
    await openDrawer();
    // No problems: Network is the default.
    expect(q('[data-devtools-tab="network"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-devtools-tab-badge="issues"]')).toBeNull();
    await openTab('issues');
    const empty = q('[data-devtools-issues-empty]')!;
    expect(empty.textContent).toContain('Sin problemas en esta pestaña');
    expect(empty.querySelector('[data-devtools-empty-footnote]')!.textContent).toBe('Registrado: 2 peticiones · 1 mensaje de consola, sin ningún fallo.');
    expect(q('[data-error-filter]')).toBeNull();
  });
});

describe('readable network rows', () => {
  it('summarises the log and shows status text, action and slowness on each row', async () => {
    mount();
    await openDrawer();
    await openTab('network');
    const bar = q('[data-devtools-net-summary]')!;
    expect(q('[data-devtools-net-count]')!.textContent).toBe('11 peticiones');
    expect(bar.querySelector('[data-devtools-net-sum-errors]')!.textContent).toBe('3 errores');
    expect(bar.querySelector('[data-devtools-net-sum-slow]')!.textContent).toBe('1 lenta');
    expect(bar.querySelector('[data-devtools-net-sum-bytes]')!.textContent).toMatch(/kB$/);
    expect(bar.querySelector('[data-devtools-net-sum-span]')).not.toBeNull();

    expect(q('[data-devtools-req="r-pay-1"] [data-devtools-req-status]')!.textContent).toBe('500 Internal Server Error');
    expect(q('[data-devtools-req="r-receipt-3"] [data-devtools-req-status]')!.textContent).toBe('404 Not Found');
    expect(q('[data-devtools-req="r-doc-1"] [data-devtools-req-status]')!.textContent).toBe('200 OK');
    expect(q('[data-devtools-req="r-pay-1"] [data-devtools-req-action]')!.textContent).toBe('← Pagar');
    expect(q('[data-devtools-req="r-order-2"]')!.dataset.durationTone).toBe('very-slow');
    expect(q('[data-devtools-req="r-order-1"]')!.dataset.durationTone).toBe('normal');

    // The summary's counts are shortcuts to their filters.
    bar.querySelector<HTMLButtonElement>('[data-devtools-net-sum-errors]')!.click();
    expect(reqIds()).toEqual(['r-pay-1', 'r-cors-2', 'r-receipt-3']);
    expect(q('[data-devtools-net-errors]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('tells the user what to do when nothing was recorded', async () => {
    requests = [];
    mount();
    await openDrawer();
    await openTab('network');
    const empty = q('[data-devtools-net-empty]')!;
    expect(empty.textContent).toContain('Interactúa con la página o recárgala');
    expect(empty.querySelector('[data-devtools-empty-footnote]')!.textContent).toMatch(/^3 navegaciones sin peticiones · última \d\d:\d\d:\d\d$/);
    expect(qa('[data-devtools-nav]')).toHaveLength(0);
  });
});

describe('readable console rows', () => {
  it('shows the action before an error, and Ask AI on warnings and errors only', async () => {
    mount();
    await openDrawer();
    await openTab('console');
    expect(q('[data-devtools-entry="11"] [data-devtools-entry-action]')!.textContent).toContain('tras click en «Pagar»');
    expect(q('[data-devtools-entry="10"] [data-devtools-ask-entry]')).not.toBeNull();
    expect(q('[data-devtools-entry="8"] [data-devtools-ask-entry]')).toBeNull();
    expect(q('[data-devtools-entry="8"] [data-devtools-entry-action]')).toBeNull();
  });

  it('replaces bare separators with an empty state', async () => {
    entries = [];
    mount();
    await openDrawer();
    await openTab('console');
    const empty = q('[data-devtools-console-empty]')!;
    expect(empty.textContent).toContain('Todavía no hay mensajes de consola');
    expect(empty.querySelector('[data-devtools-empty-footnote]')!.textContent).toMatch(/^3 navegaciones sin mensajes · última /);
    expect(qa('[data-devtools-console-list] [data-devtools-nav]')).toHaveLength(0);
  });
});

describe('AI strip', () => {
  it('with Developer mode off, says agents cannot read the tab and opens the settings', async () => {
    dev.applyDevMcpStatus(status(false));
    mount();
    await openDrawer();
    const chip = q<HTMLButtonElement>('[data-devtools-ai-access]')!;
    expect(chip.dataset.devtoolsAiAccess).toBe('devmode-off');
    expect(chip.textContent).toBe('Agentes de IA: apagado');
    const opened: unknown[] = [];
    const on = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener('astral:open-settings', on);
    chip.click();
    window.removeEventListener('astral:open-settings', on);
    expect(opened).toEqual([{ tab: 'developer' }]);
  });

  it('shares the tab with the same action as the header switch, and the summary follows', async () => {
    mount();
    await openDrawer();
    const chip = () => q<HTMLButtonElement>('[data-devtools-ai-access]')!;
    expect(chip().getAttribute('aria-pressed')).toBe('false');
    expect(chip().textContent).toBe('La IA no puede leer esta pestaña');
    expect(q('[data-devtools-ai-tab]')).toBeNull();

    const s = submitted();
    q<HTMLButtonElement>('[data-devtools-ai-ask]')!.click();
    chip().click();
    await settle();
    expect(calls('devmcp_set_tab_shared')).toEqual([['devmcp_set_tab_shared', { tabId: TAB, shared: true }]]);
    expect(chip().getAttribute('aria-pressed')).toBe('true');
    expect(chip().textContent).toBe('La IA puede leer esta pestaña');
    expect(q('[data-devtools-ai-tab]')!.textContent).toBe(`tabId: ${TAB}`);
    // The same state the header's "Share with AI" switch reads.
    expect(dev.isTabShared(TAB)).toBe(true);
    q<HTMLButtonElement>('[data-devtools-ai-ask]')!.click();
    s.stop();

    expect(s.asked[0]).toMatch(/^Revisa la actividad de esta pestaña del navegador/);
    expect(s.asked[0]).toContain('seq 9 · id r-pay-1');
    expect(s.asked[0]).not.toContain('MCP');
    expect(s.asked[1]).toContain('`errors({"tabId":"browser-1"})`');
    expect(s.asked[1]).toContain('`network_requests({"tabId":"browser-1","status":"error"})`');
    expect(s.asked[1]).not.toMatch(/authorization|cookie/i);

    q<HTMLButtonElement>('[data-devtools-ai-copy]')!.click();
    await settle();
    expect(writeText.mock.calls.at(-1)![0]).toBe(s.asked[1]);
    expect(q('[data-devtools-note]')!.textContent).toBe('Resumen copiado. Pégalo en tu IA.');

    chip().click();
    await settle();
    expect(calls('devmcp_set_tab_shared').at(-1)).toEqual(['devmcp_set_tab_shared', { tabId: TAB, shared: false }]);
  });

  it('shows the tab as readable when the scope covers every browser tab', async () => {
    dev.applyDevMcpStatus({ ...status(true), settings: { ...status(true).settings, scope: 'browser' } });
    mount();
    await openDrawer();
    expect(q('[data-devtools-ai-access]')!.dataset.devtoolsAiAccess).toBe('widened');
    expect(q('[data-devtools-ai-access]')!.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('request timing (#33)', () => {
  it('shows the phases as a stacked bar, in the row and in the detail', async () => {
    requests = [...fx.ALL_REQUESTS.filter((r) => r.id !== 'r-order-1'), { ...fx.ORDER_1, timing: { queueMs: 4, dnsMs: 2, connectMs: 30, tlsMs: 14, ttfbMs: 170, downloadMs: 16 } }];
    mount();
    await openDrawer();
    await openTab('network');
    const row = q('[data-devtools-req="r-order-1"]')!;
    expect([...row.querySelectorAll<HTMLElement>('[data-timing-segment]')].map((e) => e.dataset.timingSegment)).toEqual(['queueMs', 'dnsMs', 'connectMs', 'tlsMs', 'ttfbMs', 'downloadMs']);
    row.click();
    qa('[data-devtools-detail] [role="tab"]')[2].click();
    const stack = q('[data-devtools-timing-stack]')!;
    expect(stack.textContent).toContain('Cola 4 ms');
    expect(stack.querySelector('[role="img"]')!.getAttribute('aria-label')).toContain('Conexión 16 ms, TLS 14 ms');
    expect(q('[data-devtools-phases]')!.textContent).toContain('Cola');
    expect(q('[data-devtools-timing-restricted]')).toBeNull();
  });

  it('says why a cross-origin request has no phases', async () => {
    requests = [...fx.ALL_REQUESTS, fx.CDN_RESTRICTED];
    mount();
    await openDrawer();
    await openTab('network');
    q('[data-devtools-req="r-cdn-1"]')!.click();
    qa('[data-devtools-detail] [role="tab"]')[2].click();
    expect(q('[data-devtools-timing-restricted]')!.textContent).toContain('no envió Timing-Allow-Origin');
    expect(q('[data-devtools-phases]')).toBeNull();
    expect(q('[data-devtools-detail-duration]')!.textContent).toBe('140 ms');
  });
});

describe('performance tab (#33)', () => {
  it('invites a reload when there is nothing measured yet', async () => {
    mount();
    await openDrawer();
    await openTab('perf');
    expect(q('[data-devtools-perf-empty]')!.textContent).toContain('Aún no hay datos de rendimiento');
  });

  it('shows the current document: vitals, unsupported and pending states, hints, timeline and weight', async () => {
    perf = [fx.PERF_LOAD, fx.PERF_RELOAD];
    mount();
    await openDrawer();
    // One poor vital on the current document (INP): the tab says so.
    expect(q('[data-devtools-tab-badge="perf"]')!.textContent).toBe('1');
    await openTab('perf');
    expect(q('[data-devtools-tab="perf"]')!.textContent).toContain('Rendimiento');
    expect(q('[data-devtools-perf-which]')!.textContent).toBe('Página actual');
    expect(q('[data-devtools-perf-phase]')!.textContent).toBe('Final');

    const tile = (k: string) => q(`[data-devtools-vital="${k}"]`)!;
    expect(qa('[data-devtools-vital]').map((e) => e.dataset.devtoolsVital)).toEqual(['ttfb', 'fcp', 'lcp', 'inp', 'cls']);
    expect(tile('cls').dataset.status).toBe('unsupported');
    expect(tile('cls').querySelector('[data-devtools-vital-value]')!.textContent).toBe('No soportado por WebKit');
    expect(tile('cls').textContent).not.toMatch(/\b0\b/);
    expect(tile('inp').dataset.rating).toBe('poor');
    expect(tile('inp').querySelector('[data-devtools-vital-value]')!.textContent).toBe('620 ms');
    expect(tile('inp').querySelector('[data-devtools-vital-rating]')!.textContent).toBe('Malo');
    expect(tile('lcp').querySelector('[data-devtools-vital-lcp-el]')!.textContent).toBe('El elemento <h1>');

    expect(q('[data-devtools-perf-hint="inp"]')!.dataset.tone).toBe('poor');
    expect(q('[data-devtools-perf-timeline] [data-devtools-perf-mark="lcp"]')).not.toBeNull();
    expect(q('[data-devtools-perf-timeline] [data-devtools-perf-mark="fp"]')).toBeNull();
    expect(qa('[data-devtools-perf-weight] [data-devtools-perf-type]').map((e) => e.dataset.devtoolsPerfType)).toEqual(['document', 'img', 'script', 'link']);
    expect(q('[data-devtools-perf-restricted]')!.textContent).toContain('1 recursos de otros orígenes');
    // Laid out beside the webview like the rest of the drawer: nothing floats over it.
    expect(qa('[data-devtools-perf] *').some((e) => getComputedStyle(e).position === 'fixed')).toBe(false);
  });

  it("compares the page's recent loads and refetches when a new load arrives", async () => {
    perf = [fx.PERF_LOAD, fx.PERF_RELOAD];
    mount();
    await openDrawer();
    stopBridge = activity.installDevtoolsActivityBridge();
    await settle();
    await openTab('perf');
    expect(calls('devtools_perf_history')[0][1]).toEqual({ url: fx.PERF_RELOAD.url, limit: activity.PERF_HISTORY_LIMIT });
    const rows = qa('[data-devtools-perf-history-table] tbody tr');
    expect(rows).toHaveLength(3);
    expect(rows[0].dataset.current).toBe('true');
    expect(rows[2].textContent).toContain('otra pestaña');
    expect(q('[data-devtools-perf-delta="lcp"]')!.textContent).toBe('↓ 60%');
    const lcp = q('[data-devtools-perf-trend="lcp"]')!;
    expect(lcp.dataset.trend).toBe('faster');
    expect(lcp.textContent).toMatch(/^LCP \d+% más rápido de lo normal$/);

    const n = calls('devtools_perf_history').length;
    const next: PerfRecord = { ...fx.PERF_RELOAD, id: 'doc-c', seq: 50, navId: 4, ts: fx.PERF_RELOAD.ts + 60_000, phase: 'loading' };
    emit({ tabId: TAB, perf: [next] });
    await settle();
    expect(calls('devtools_perf_history').length).toBe(n + 1);
    expect(q('[data-devtools-perf-phase]')!.textContent).toBe('Cargando');
    // The same document updated in place is one row, not two.
    emit({ tabId: TAB, perf: [{ ...next, seq: 51, phase: 'loaded' }] });
    await settle();
    expect(qa('[data-devtools-perf-doc]')).toHaveLength(3);
    expect(calls('devtools_perf_history').length).toBe(n + 2);
  });

  it('opens a previous document and comes back to the current one', async () => {
    perf = [fx.PERF_LOAD, fx.PERF_RELOAD];
    mount();
    await openDrawer();
    await openTab('perf');
    const docs = qa('[data-devtools-perf-doc]');
    expect(docs.map((d) => d.dataset.devtoolsPerfDoc)).toEqual(['doc-b', 'doc-a']);
    docs[1].click();
    await settle();
    expect(q('[data-devtools-perf-which]')!.textContent).toBe('Documento anterior');
    expect(q('[data-devtools-vital="lcp"] [data-devtools-vital-value]')!.textContent).toBe('3,2 s');
    expect(q('[data-devtools-perf-hint="lcp"]')!.textContent).toBe('LCP lento: la imagen hero.png tarda 3,2 s en aparecer.');
    expect(q('[data-devtools-perf-history-table] tr[data-current]')!.dataset.devtoolsPerfSample).toBe('16');
    q<HTMLButtonElement>('[data-devtools-perf-latest]')!.click();
    await settle();
    expect(q('[data-devtools-perf-which]')!.textContent).toBe('Página actual');
  });

  it('asks the AI, feeds the tab summary, and clears through Rust', async () => {
    perf = [fx.PERF_LOAD, fx.PERF_RELOAD];
    dev.applyDevMcpStatus({ ...status(true), sharedTabs: [TAB] });
    mount();
    await openDrawer();
    await openTab('perf');
    const asked: string[] = [];
    const onAsk = (e: Event) => asked.push((e as CustomEvent<{ text: string }>).detail.text);
    window.addEventListener('astral:submit-query', onAsk);
    q<HTMLButtonElement>('[data-devtools-perf-ask]')!.click();
    q<HTMLButtonElement>('[data-devtools-ai-ask]')!.click();
    window.removeEventListener('astral:submit-query', onAsk);
    expect(asked[0]).toMatch(/^Revisa el rendimiento de \/orders\/42/);
    expect(asked[0]).toContain('INP 620 ms (malo)');
    expect(asked[0]).toContain('`page_performance({"tabId":"browser-1"})`');
    expect(asked[1]).toContain('**Rendimiento (página actual)**');
    expect(asked[1]).toContain('page_performance');

    q<HTMLButtonElement>('[data-devtools-perf-clear]')!.click();
    await settle();
    expect(calls('devtools_activity_clear')).toEqual([['devtools_activity_clear', { tabId: TAB, what: 'perf' }]]);
    expect(q('[data-devtools-perf-empty]')).not.toBeNull();
    expect(activity.activityOf(TAB).requests.length).toBeGreaterThan(0);
  });
});

describe('agent-driven (devmcp:devtools-show)', () => {
  const show = (payload: unknown) => handlers.get('devmcp:devtools-show')!({ payload });
  const selectedTab = () => qa(`[data-devtools-drawer="${TAB}"] [role="tablist"]`)[0]?.querySelector('[aria-selected="true"]')?.getAttribute('data-devtools-tab');

  it('opens the drawer at the requested view, switches it and closes it', async () => {
    stopBridge = activity.installDevtoolsActivityBridge();
    mount();
    await settle();
    expect(q('[data-devtools-drawer]')).toBeNull();
    show({ tabId: TAB, close: false, view: 'console' });
    await settle();
    expect(q(`[data-devtools-drawer="${TAB}"]`)).not.toBeNull();
    expect(activity.isDrawerOpen(TAB)).toBe(true);
    expect(selectedTab()).toBe('console');
    expect(calls('devtools_watch')[0]).toEqual(['devtools_watch', { tabId: TAB, on: true }]);

    show({ tabId: TAB, close: false, view: 'performance' });
    await settle();
    expect(selectedTab()).toBe('perf');
    expect(activity.drawerFocus(TAB)).toBeNull();

    show({ tabId: TAB, close: true });
    await settle();
    expect(q('[data-devtools-drawer]')).toBeNull();
    // Reopened by hand later, the drawer does not replay the agent's ask.
    await openDrawer();
    expect(selectedTab()).toBe('issues');
  });

  it("selects a request and opens its Timing details, and the user's pick then holds", async () => {
    stopBridge = activity.installDevtoolsActivityBridge();
    mount();
    await settle();
    show({ tabId: TAB, close: false, view: 'network', requestId: 'r-pay-1', detailTab: 'timing' });
    await settle();
    expect(selectedTab()).toBe('network');
    expect(q('[data-devtools-detail="r-pay-1"]')).not.toBeNull();
    expect(q('[data-devtools-req="r-pay-1"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-devtools-detail] [aria-selected="true"]')?.getAttribute('data-devtools-tab')).toBe('timing');
    expect(q('[data-devtools-phases]')).not.toBeNull();

    // Live activity does not drag the detail back to Timing.
    q<HTMLButtonElement>('[data-devtools-detail] [data-devtools-tab="headers"]')!.click();
    emit({ tabId: TAB, entries: [] });
    await settle();
    expect(q('[data-devtools-detail] [aria-selected="true"]')?.getAttribute('data-devtools-tab')).toBe('headers');
  });

  it("opens a request's Response tab when the agent asks for it", async () => {
    stopBridge = activity.installDevtoolsActivityBridge();
    mount();
    await settle();
    show({ tabId: TAB, close: false, view: 'network', requestId: 'r-pay-1', detailTab: 'response' });
    await settle();
    expect(q('[data-devtools-detail="r-pay-1"]')).not.toBeNull();
    expect(q('[data-devtools-detail] [aria-selected="true"]')?.getAttribute('data-devtools-tab')).toBe('response');
  });

  it('ignores malformed asks', () => {
    expect(activity.applyDevtoolsShow({ tabId: TAB, close: false, view: 'elements' as never })).toBe(false);
    expect(activity.applyDevtoolsShow({ tabId: '', close: false, view: 'network' })).toBe(false);
    expect(activity.applyDevtoolsShow(null)).toBe(false);
    expect(activity.isDrawerOpen(TAB)).toBe(false);
  });
});
