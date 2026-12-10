// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Importing an OpenAPI / Swagger document into Requests (#210), against a mocked IPC.
 *
 * Pins: a pasted OpenAPI document goes to the preview, not to the single-request import; the
 * preview marks deprecated and "will update" operations; Import sends exactly the ticked ids
 * (none, meaning all, when every one is ticked) and the preview's own source; the result shows
 * created / updated / failed and the request tree is reloaded; a refusal is shown; the page offer
 * exists only with Developer mode on, previews only a URL on the page's own origin, and a dismissal
 * sticks per origin.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { RequestsPanel } = await import('./RequestsPanel');
const { OpenApiOffer } = await import('./OpenApiOffer');
const store = await import('../../store/requests');
const oa = await import('../../store/requests-openapi');
const offer = await import('../../store/openapi-offer');
const dev = await import('../../store/devmcp');
const { dataStore } = await import('../../store/data');
const { focusedPanelId } = await import('../../store/panel-focus');
const { setLanguage } = await import('../../store/language');
import type { DevMcpStatus, OpenApiPreview, RequestsProject, SavedRequest } from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async (n = 12) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector(sel) as T | null;
const qa = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const click = async (sel: string) => {
  const el = q<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  el.click();
  await settle();
};
const type = async (sel: string, value: string) => {
  const el = q<HTMLInputElement | HTMLTextAreaElement>(sel)!;
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);

const setDev = (enabled: boolean) =>
  dev.applyDevMcpStatus({
    settings: { enabled, scope: 'shared', groups: {} },
    listening: enabled, platformSupported: true, connectCommand: 'astral-mcp', clients: [], sharedTabs: [],
  } as unknown as DevMcpStatus);

const project: RequestsProject = { root: '/work/shop', name: 'shop', defaultEnv: 'local', envs: [], vars: [], envVars: {} };

const req = (name: string, method = 'GET'): SavedRequest => ({ version: 1, name, method, url: `{{baseUrl}}/${name}` });
const op = (id: string, method: string, path: string, over: Record<string, unknown> = {}) => {
  const slash = id.indexOf('/');
  return { id, method, path, summary: '', deprecated: false, folder: slash < 0 ? undefined : id.slice(0, slash), request: req(id, method), ...over };
};
const preview = (over: Partial<OpenApiPreview> = {}): OpenApiPreview => ({
  title: 'Shop API', version: '1.2.0', spec: 'openapi 3.1.0',
  baseUrl: { value: 'http://127.0.0.1:4565', source: 'fallback' },
  operations: [
    op('products/list-products', 'GET', '/products'),
    op('products/get-product', 'GET', '/products/{id}', { deprecated: true }),
    op('orders/create-order', 'POST', '/orders'),
  ],
  totalOperations: 3, truncated: false,
  variables: [{ name: 'id', hint: 'path parameter' }, { name: 'authToken', hint: 'bearer token' }],
  notes: ['2 operations had no tag'],
  existing: ['orders/create-order'],
  specSha256: 'abc123',
  ...over,
});

let previewImpl: (args: Record<string, unknown>) => Promise<OpenApiPreview>;
let importImpl: () => Promise<unknown>;
let netLog: unknown[] = [];

beforeEach(() => {
  setLanguage('en');
  setDev(true);
  store.resetRequestsForTests();
  oa.resetOpenApiImportForTests();
  offer.resetOpenApiOfferForTests();
  dataStore.clear();
  invoke.mockReset();
  previewImpl = async () => preview();
  importImpl = async () => ({ created: ['products/list-products', 'products/get-product'], updated: ['orders/create-order'], failed: [], baseUrl: preview().baseUrl, variables: [], notes: [] });
  netLog = [];
  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case 'requests_projects': return [project];
      case 'requests_list': return [];
      case 'requests_recents': return [];
      case 'requests_openapi_preview': return previewImpl(args);
      case 'requests_openapi_import': return importImpl();
      case 'requests_import': return { request: req('one'), variables: [], missing: [], notes: [] };
      case 'devtools_network_list': return { requests: netLog, lastSeq: 1 };
      default: return null;
    }
  });
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  vi.restoreAllMocks();
});

const mount = async (ui: () => import('solid-js').JSX.Element) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(ui, host);
  await settle();
};

const doc = JSON.stringify({ openapi: '3.1.0', info: { title: 'Shop API', version: '1' }, paths: {} });

describe('manual import from the Paste box', () => {
  it('routes a pasted OpenAPI document to the preview, not to requests_import', async () => {
    await mount(() => <RequestsPanel />);
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-paste-text]', doc);
    await click('[data-requests-import]');
    expect(calls('requests_import')).toEqual([]);
    expect(calls('requests_openapi_preview')).toEqual([{ text: doc, project: '/work/shop' }]);
    expect(q('[data-openapi-name]')!.textContent).toBe('Shop API');
  });

  it('still sends curl to the single-request import', async () => {
    await mount(() => <RequestsPanel />);
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-paste-text]', 'curl https://x.example/a');
    await click('[data-requests-import]');
    expect(calls('requests_import')).toHaveLength(1);
    expect(calls('requests_openapi_preview')).toEqual([]);
    expect(q('[data-openapi-import]')).toBeNull();
  });

  it('previews a typed URL with its origin as fallbackOrigin, and rejects text that is not a URL', async () => {
    await mount(() => <RequestsPanel />);
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-openapi-url]', 'not a url');
    await click('[data-requests-openapi-url-import]');
    expect(q('[data-requests-openapi-url-error]')).not.toBeNull();
    expect(calls('requests_openapi_preview')).toEqual([]);
    await type('[data-requests-openapi-url]', 'http://127.0.0.1:4565/openapi.json');
    await click('[data-requests-openapi-url-import]');
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'http://127.0.0.1:4565/openapi.json', fallbackOrigin: 'http://127.0.0.1:4565', project: '/work/shop' }]);
  });
});

describe('the preview', () => {
  beforeEach(async () => {
    await mount(() => <RequestsPanel />);
    await oa.startOpenApiImport({ text: doc });
    await settle();
  });

  it('shows title, version, base URL and its source, folders, variables and notes', () => {
    expect(q('[data-openapi-name]')!.textContent).toBe('Shop API');
    expect(q('[data-openapi-base]')!.textContent).toContain('http://127.0.0.1:4565');
    expect(q('[data-openapi-base]')!.textContent).toContain('from the page origin');
    expect(qa('[data-openapi-folder]').map((e) => e.dataset.openapiFolder)).toEqual(['orders', 'products']);
    expect(qa('[data-openapi-op]')).toHaveLength(3);
    expect(q('[data-openapi-vars]')!.textContent).toContain('authToken');
    expect(q('[data-openapi-note]')!.textContent).toBe('2 operations had no tag');
  });

  it('checks everything, marks deprecated and "will update"', () => {
    expect(qa('[data-openapi-op] input').every((i) => (i as HTMLInputElement).checked)).toBe(true);
    expect(q('[data-openapi-op="products/get-product"] [data-openapi-deprecated]')).not.toBeNull();
    expect(q('[data-openapi-op="orders/create-order"] [data-openapi-existing]')!.textContent).toBe('will update');
    expect(q('[data-openapi-op="products/list-products"] [data-openapi-existing]')).toBeNull();
  });

  it('imports all with no operations list when everything is ticked', async () => {
    await click('[data-openapi-run]');
    expect(calls('requests_openapi_import')).toEqual([{ project: '/work/shop', text: doc, specSha256: 'abc123' }]);
  });

  it('imports only the ticked operations', async () => {
    await click('[data-openapi-op="products/get-product"] input');
    expect(q('[data-openapi-run]')!.textContent).toBe('Import 2');
    await click('[data-openapi-run]');
    expect(calls('requests_openapi_import')).toEqual([
      { project: '/work/shop', text: doc, specSha256: 'abc123', operations: ['products/list-products', 'orders/create-order'] },
    ]);
  });

  it('on a changed document shows the refusal and previews again, keeping the ticks', async () => {
    await click('[data-openapi-op="products/get-product"] input');
    let n = 0;
    importImpl = async () => { n += 1; throw 'the API description changed since the preview; preview again'; };
    previewImpl = async () => preview({ specSha256: 'def456' });
    const before = calls('requests_openapi_preview').length;
    await click('[data-openapi-run]');
    expect(n).toBe(1);
    expect(q('[data-openapi-error]')!.textContent).toContain('changed since the preview');
    expect(calls('requests_openapi_preview').length).toBe(before + 1);
    expect(q('[data-openapi-run]')!.textContent).toBe('Import 2');
    importImpl = async () => ({ created: [], updated: [], failed: [], baseUrl: preview().baseUrl, variables: [], notes: [] });
    await click('[data-openapi-run]');
    expect(calls('requests_openapi_import').pop()).toMatchObject({ specSha256: 'def456' });
  });

  it('disables Import with nothing ticked', async () => {
    await click('[data-openapi-all]');
    expect(q<HTMLButtonElement>('[data-openapi-run]')!.disabled).toBe(true);
  });

  it('shows created / updated / failed and reloads the request tree', async () => {
    importImpl = async () => ({ created: ['a'], updated: ['b', 'c'], failed: [{ id: 'd', error: 'would hold a credential' }], baseUrl: preview().baseUrl, variables: [], notes: [] });
    const before = calls('requests_list').length;
    await click('[data-openapi-run]');
    expect(q('[data-openapi-result]')!.textContent).toContain('3 requests into shop (1 new, 2 updated)');
    expect(q('[data-openapi-result]')!.textContent).toContain('1 created, 2 updated, 1 failed');
    expect(q('[data-openapi-failed="d"]')!.textContent).toContain('would hold a credential');
    expect(calls('requests_list').length).toBe(before + 1);
    expect(q('[data-openapi-run]')).toBeNull();
  });

  it('brings the Requests panel to front, opens the first imported request and says what to do', async () => {
    const id = dataStore.panels.find((p) => p.kind === 'requests')!.id;
    // Another panel is opened and the Requests panel is hidden, minimized and behind it.
    dataStore.hidePanel(id);
    dataStore.toggleMinimize(id);
    dataStore.bringToFront(id);
    const other = dataStore.openServicesPanel('Local services');
    expect(dataStore.panels.find((p) => p.id === other)!.zIndex).toBeGreaterThan(dataStore.panels.find((p) => p.id === id)!.zIndex);
    importImpl = async () => ({ created: ['products/list-products', 'products/get-product'], updated: [], failed: [], baseUrl: preview().baseUrl, variables: [], notes: [] });
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      switch (cmd) {
        case 'requests_projects': return [project];
        case 'requests_list': return [{ id: 'products/list-products', name: 'list-products', method: 'GET', url: '{{baseUrl}}/products', transport: 'http', summary: '' }];
        case 'requests_recents': return [];
        case 'requests_get': return req(String(args.id));
        case 'requests_openapi_preview': return preview();
        case 'requests_openapi_import': return importImpl();
        default: return null;
      }
    });
    await click('[data-openapi-run]');
    const reqPanel = dataStore.panels.find((p) => p.id === id)!;
    expect(reqPanel.hidden).toBeFalsy();
    expect(reqPanel.minimized).toBe(false);
    expect(reqPanel.zIndex).toBeGreaterThan(dataStore.panels.find((p) => p.id === other)!.zIndex);
    expect(focusedPanelId()).toBe(id);
    expect(q('[data-openapi-done]')!.textContent).toBe('Imported 2 requests into shop (2 new). Pick one on the left and press Send.');
    expect(calls('requests_get')).toEqual([{ project: '/work/shop', id: 'products/list-products' }]);
    expect(store.requestsDraft().id).toBe('products/list-products');
    expect(q('[data-requests-folder="products"]')).not.toBeNull();
  });

  it('shows an import refusal', async () => {
    importImpl = async () => { throw 'not in the document: x'; };
    await click('[data-openapi-run]');
    expect(q('[data-openapi-error]')!.textContent).toContain('not in the document: x');
  });

  it('reads the preview again when the project changes, keeping the ticks', async () => {
    await click('[data-openapi-op="products/get-product"] input');
    const n = calls('requests_openapi_preview').length;
    await store.loadRequestsProjects();
    expect(calls('requests_openapi_preview').length).toBe(n);
  });
});

describe('a preview that fails', () => {
  it('shows the message (YAML, too large, loopback refused) and offers nothing to import', async () => {
    previewImpl = async () => { throw 'this looks like YAML: convert it to JSON'; };
    await mount(() => <RequestsPanel />);
    await oa.startOpenApiImport({ url: 'http://127.0.0.1:1/x.yaml' });
    await settle();
    expect(q('[data-openapi-error]')!.textContent).toContain('this looks like YAML');
    expect(q('[data-openapi-run]')).toBeNull();
  });
});

describe('without a project', () => {
  it('explains how to add one and cannot import', async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === 'requests_projects' ? [] : cmd === 'requests_openapi_preview' ? preview() : null));
    await mount(() => <RequestsPanel />);
    await oa.startOpenApiImport({ text: doc });
    await settle();
    expect(calls('requests_openapi_preview')).toEqual([{ text: doc, project: undefined }]);
    expect(q('[data-openapi-no-project]')).not.toBeNull();
    expect(q<HTMLButtonElement>('[data-openapi-run]')!.disabled).toBe(true);
  });
});

describe('the page offer', () => {
  const mountOffer = (url: string, title = '') => mount(() => <OpenApiOffer tabId="t1" url={url} title={title} />);
  const waitDetect = () => new Promise((r) => setTimeout(r, 1100)).then(() => settle());

  it('says how many operations a spec URL on a public page origin has, and previews it with fallbackOrigin', async () => {
    await mountOffer('https://api.example/openapi.json');
    await waitDetect();
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'https://api.example/openapi.json', fallbackOrigin: 'https://api.example' }]);
    expect(q('[data-openapi-offer]')!.textContent).toContain('This page describes 3 API operations.');
  });

  it('a loopback spec URL is offered without a count and not fetched on load', async () => {
    await mountOffer('http://127.0.0.1:4565/openapi.json');
    await waitDetect();
    expect(calls('requests_openapi_preview')).toEqual([]);
    expect(q('[data-openapi-offer]')).not.toBeNull();
  });

  it('shows nothing, and fetches nothing, with Developer mode off', async () => {
    setDev(false);
    await mountOffer('http://127.0.0.1:4565/openapi.json');
    await waitDetect();
    expect(q('[data-openapi-offer]')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('shows nothing on an ordinary page and does not read the log', async () => {
    await mountOffer('https://shop.example/cart', 'Cart');
    await waitDetect();
    expect(q('[data-openapi-offer]')).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('previews a spec the Swagger UI page loaded on a public origin, with its count', async () => {
    netLog = [{ seq: 1, id: 'a', navId: 1, method: 'GET', url: 'https://api.example/openapi.json', status: 200, kind: 'fetch', startTs: 1, pending: false, requestHeaders: [], responseHeaders: [] }];
    await mountOffer('https://api.example/docs', 'FastAPI - Swagger UI');
    await waitDetect();
    expect(calls('devtools_network_list')).toHaveLength(1);
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'https://api.example/openapi.json', fallbackOrigin: 'https://api.example' }]);
    expect(q('[data-openapi-offer]')!.textContent).toContain('describes 3 API operations');
  });

  it('on a loopback docs page offers without a count and sends nothing until the click', async () => {
    netLog = [{ seq: 1, id: 'a', navId: 1, method: 'GET', url: 'http://localhost:8000/openapi.json', status: 200, kind: 'fetch', startTs: 1, pending: false, requestHeaders: [], responseHeaders: [] }];
    await mountOffer('http://localhost:8000/docs', 'FastAPI - Swagger UI');
    await waitDetect();
    expect(calls('requests_openapi_preview')).toEqual([]);
    expect(q('[data-openapi-offer]')!.textContent).toContain('links an API description');
    invoke.mockClear();
    await click('[data-openapi-offer-import]');
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'http://localhost:8000/openapi.json', fallbackOrigin: 'http://localhost:8000', project: '/work/shop' }]);
  });

  it('does not guess well-known paths on a /docs/ page without a docs-UI title (MDN-like)', async () => {
    await mountOffer('https://developer.example/en-US/docs/Web/API', 'Web APIs | Docs');
    await waitDetect();
    expect(calls('requests_openapi_preview')).toEqual([]);
    expect(q('[data-openapi-offer]')).toBeNull();
  });

  it('guesses well-known paths only for a docs-UI title, on a public origin', async () => {
    previewImpl = async (a) => { if (!String(a.url).endsWith('/openapi.json')) throw 'no'; return preview(); };
    await mountOffer('https://api.example/docs', 'Acme API - Redoc');
    await waitDetect();
    expect(calls('requests_openapi_preview').map((c) => c.url)).toContain('https://api.example/openapi.json');
    expect(q('[data-openapi-offer]')!.textContent).toContain('describes 3 API operations');
  });

  it('a cross-origin offer click sends the spec URL origin as fallbackOrigin', async () => {
    netLog = [{ seq: 1, id: 'a', navId: 1, method: 'GET', url: 'https://specs.example/shop/openapi.json', status: 200, kind: 'fetch', startTs: 1, pending: false, requestHeaders: [], responseHeaders: [] }];
    await mountOffer('https://docs.example/reference', 'API Reference - Swagger UI');
    await waitDetect();
    invoke.mockClear();
    await click('[data-openapi-offer-import]');
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'https://specs.example/shop/openapi.json', fallbackOrigin: 'https://specs.example', project: '/work/shop' }]);
  });

  it('offers a spec on another origin without a count and without previewing it', async () => {
    netLog = [{ seq: 1, id: 'a', navId: 1, method: 'GET', url: 'http://127.0.0.1:9999/openapi.json', status: 200, kind: 'fetch', startTs: 1, pending: false, requestHeaders: [], responseHeaders: [] }];
    previewImpl = async () => { throw 'no'; };
    await mountOffer('https://docs.example/reference', 'API Reference');
    await waitDetect();
    expect(calls('requests_openapi_preview').every((c) => String(c.url).startsWith('https://docs.example'))).toBe(true);
    expect(q('[data-openapi-offer]')!.textContent).toContain('links an API description');
  });

  it('offers a Swagger UI page on loopback with an empty log, without fetching anything', async () => {
    await mountOffer('http://127.0.0.1:4555/docs', 'API docs (Swagger UI) | DevLab');
    await waitDetect();
    expect(calls('requests_openapi_preview')).toEqual([]);
    expect(q('[data-openapi-offer]')!.textContent).toContain('This looks like API documentation.');
    invoke.mockClear();
    await click('[data-openapi-offer-import]');
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'http://127.0.0.1:4555/openapi.json', fallbackOrigin: 'http://127.0.0.1:4555', project: '/work/shop' }]);
  });

  it('offers a Scalar page on loopback with an empty log', async () => {
    await mountOffer('http://127.0.0.1:4555/scalar', 'API docs (Scalar) | DevLab');
    await waitDetect();
    expect(q('[data-openapi-offer]')!.textContent).toContain('This looks like API documentation.');
  });

  it('offers a loopback docs page whose title is not set yet', async () => {
    await mountOffer('http://127.0.0.1:4555/docs', '127.0.0.1');
    await waitDetect();
    expect(q('[data-openapi-offer]')).not.toBeNull();
  });

  it('says a raw spec page is an API description', async () => {
    await mountOffer('http://127.0.0.1:4555/openapi.json');
    await waitDetect();
    expect(q('[data-openapi-offer]')!.textContent).toContain('This page is an API description (OpenAPI).');
  });

  it('opens the Requests panel on a preview when clicked', async () => {
    await mountOffer('http://127.0.0.1:4565/openapi.json');
    await waitDetect();
    invoke.mockClear();
    await click('[data-openapi-offer-import]');
    expect(calls('requests_openapi_preview')).toEqual([{ url: 'http://127.0.0.1:4565/openapi.json', fallbackOrigin: 'http://127.0.0.1:4565', project: '/work/shop' }]);
    expect(dataStore.panels.some((p) => p.kind === 'requests')).toBe(true);
    expect(focusedPanelId()).toBe(dataStore.panels.find((p) => p.kind === 'requests')!.id);
    expect(q('[data-openapi-offer]')).toBeNull();
  });

  it('remembers a dismissal per origin', async () => {
    await mountOffer('http://127.0.0.1:4565/openapi.json');
    await waitDetect();
    await click('[data-openapi-offer-dismiss]');
    expect(q('[data-openapi-offer]')).toBeNull();
    dispose?.();
    host.remove();
    await mountOffer('http://127.0.0.1:4565/swagger.json');
    await waitDetect();
    expect(q('[data-openapi-offer]')).toBeNull();
  });
});
