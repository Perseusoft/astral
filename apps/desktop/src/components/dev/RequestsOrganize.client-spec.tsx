// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Scenarios, folders and collections of the Requests panel (#212), rendered for real against a mocked IPC.
 *
 * Pins: picking a scenario shows its body and Send passes `scenario`; editing under a scenario writes an
 * override into that scenario only, and reset removes it; folder create / rename / delete / move call the right
 * IPC (by menu and by drag and drop), a refusal is shown; the list follows `requests_order_get`; a collection
 * run shows each item as its progress event arrives, then the summary; Cancel calls the cancel command.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
type Listener = (e: { payload: unknown }) => void;
const listeners: Listener[] = [];
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, cb: Listener) => {
    listeners.push(cb);
    return () => {
      const i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    };
  }),
}));

const { RequestsPanel } = await import('./RequestsPanel');
const store = await import('../../store/requests');
const folders = await import('../../store/requests-folders');
const collections = await import('../../store/requests-collections');
const dev = await import('../../store/devmcp');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
import type {
  DevMcpStatus, RequestBrief, RequestCollection, RequestCollectionRun, RequestRunResult, RequestsOrder, RequestsProject, SavedRequest,
} from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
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
  const el = q<HTMLInputElement | HTMLTextAreaElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
};
const change = async (sel: string, value: string) => {
  const el = q<HTMLInputElement | HTMLSelectElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const key = async (sel: string, k: string) => {
  q(sel)!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  await settle();
};
const fire = (el: Element | null, type: string) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { setData() {}, effectAllowed: '', dropEffect: '' }, clientY: 0 });
  el!.dispatchEvent(e);
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);
const runArgs = () => calls('requests_run').map((c) => c.args as Record<string, unknown>);
const itemIds = () => qa('[data-requests-item]').map((e) => e.dataset.requestsItem);
const folderIds = () => qa('[data-requests-folder-head]').map((e) => e.dataset.requestsFolderHead);

const setDev = (enabled: boolean) =>
  dev.applyDevMcpStatus({
    settings: { enabled, scope: 'shared', groups: {} },
    listening: enabled, platformSupported: true, connectCommand: 'astral-mcp', clients: [], sharedTabs: [],
  } as unknown as DevMcpStatus);

const project: RequestsProject = {
  root: '/work/shop', name: 'shop', defaultEnv: 'local',
  envs: [{ name: 'local', baseUrl: 'http://127.0.0.1:4555', origin: 'http://127.0.0.1:4555', protected: false }],
  vars: [], envVars: {},
};

const briefs: RequestBrief[] = [
  { id: 'ping', name: 'Ping', method: 'GET', url: '{{baseUrl}}/ping', transport: 'auto', summary: 'ping GET', scenarios: [] },
  { id: 'orders/create-order', name: 'Create order', method: 'POST', url: '{{baseUrl}}/api/orders', transport: 'auto', summary: 'orders/create-order POST', scenarios: ['Empty cart', 'Big order'] },
  { id: 'orders/list', name: 'List orders', method: 'GET', url: '{{baseUrl}}/api/orders', transport: 'auto', summary: 'orders/list GET', scenarios: [] },
];

const saved: Record<string, SavedRequest> = {
  ping: { version: 1, name: 'Ping', method: 'GET', url: '{{baseUrl}}/ping' },
  'orders/create-order': {
    version: 1, name: 'Create order', method: 'POST', url: '{{baseUrl}}/api/orders',
    headers: { 'x-base': 'yes' }, body: { type: 'json', json: { sku: 'a', qty: 2 } },
    scenarios: [
      { name: 'Empty cart', body: { type: 'json', json: { sku: 'a', qty: 0 } } },
      { name: 'Big order', body: { type: 'json', json: { sku: 'a', qty: 500 } }, headers: { 'x-big': '1' } },
    ],
  },
};

const timings = { dns_ms: 1, ttfb_ms: 40, download_ms: 9, total_ms: 50 };
const runResult = (top: Partial<RequestRunResult> = {}): RequestRunResult => ({
  runId: 'rq-1', headline: 'POST /api/orders [local] 201 · 50 ms', passed: true,
  outcome: {
    request: { method: 'POST', url: 'http://127.0.0.1:4555/api/orders', path: '/api/orders', headers: [], body: null },
    env: 'local', transport: 'direct', target: 'local', secret_vars: [],
    samples: [{ ms: 50, status: 201, ok: true, error: null, timings }],
    response: { status: 201, headers: [], body: '{}', binary: false, truncated: false, size: 2, redirected: false, location: null, remote_ip: null },
    timings, stats: null, expects: [], error: null, confirmed: false, notes: [],
  },
  ...top,
});

let order: RequestsOrder | null;
let briefList: RequestBrief[];
let collection: RequestCollection;
let collectionRun: () => Promise<RequestCollectionRun>;
let moveImpl: (args: Record<string, unknown>) => Promise<string>;

const mockIpc = () =>
  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case 'requests_projects': return [project];
      case 'requests_list': return briefList;
      case 'requests_get': return saved[args.id as string];
      case 'requests_history': return [];
      case 'requests_recents': return [];
      case 'requests_order_get': return order;
      case 'requests_order_set': return args.order;
      case 'requests_run': { const sc = (args.args as { scenario?: string }).scenario; return runResult(sc ? { scenario: sc } : {}); }
      case 'requests_save': return { id: (args.id as string) ?? 'new', path: '.astral/requests/x.json', summary: 's' };
      case 'requests_move': return moveImpl(args);
      case 'requests_collections_list': return [{ id: 'smoke', name: 'Smoke', itemCount: collection.items.length, stopOnFailure: collection.stopOnFailure }];
      case 'requests_collection_get': return collection;
      case 'requests_collection_save': return { id: (args.id as string) ?? 'smoke', path: 'p', summary: 's' };
      case 'requests_collection_run': return collectionRun();
      case 'requests_collection_cancel': return true;
      case 'requests_run_get': return { ...runResult({ runId: args.runId as string }), version: 1, name: 'Ping', at: 0, astralVersion: '0', runId: args.runId };
      default: return null;
    }
  });

const mount = async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <RequestsPanel />, host);
  await settle();
};
const open = async (id: string) => click(`[data-requests-item="${id}"]`);
const openOrder = async () => open('orders/create-order');

beforeEach(() => {
  setLanguage('en');
  setDev(true);
  store.resetRequestsForTests();
  folders.resetFoldersForTests();
  collections.resetCollectionsForTests();
  dataStore.clear();
  localStorage.clear();
  listeners.length = 0;
  invoke.mockReset();
  order = null;
  briefList = briefs;
  collection = { version: 1, name: 'Smoke', items: [{ id: 'ping' }, { id: 'orders/create-order', scenario: 'Empty cart' }], stopOnFailure: false };
  collectionRun = async () => { throw new Error('no run expected'); };
  moveImpl = async (args) => `${(args.folder as string | null) ? `${args.folder}/` : ''}${String(args.id).split('/').pop()}`;
  mockIpc();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  vi.restoreAllMocks();
});

describe('scenarios', () => {
  it('lists Default and the request scenarios, and badges the list with their count', async () => {
    await mount();
    expect(q('[data-requests-item="orders/create-order"] [data-requests-scenario-count]')!.textContent).toBe('2');
    expect(q('[data-requests-item="ping"] [data-requests-scenario-count]')).toBeNull();
    await openOrder();
    expect([...q<HTMLSelectElement>('[data-requests-scenario]')!.options].map((o) => o.value)).toEqual(['Default', 'Empty cart', 'Big order']);
  });

  it('shows the scenario body, inherits the rest, and Send passes the scenario', async () => {
    await mount();
    await openOrder();
    await click('[data-requests-tab="body"]');
    expect(q<HTMLTextAreaElement>('[data-requests-body]')!.value).toContain('"qty": 2');
    await change('[data-requests-scenario]', 'Empty cart');
    expect(q<HTMLTextAreaElement>('[data-requests-body]')!.value).toContain('"qty": 0');
    expect(q('[data-requests-override-group="body"]')!.dataset.requestsOverride).toBe('on');
    await click('[data-requests-tab="headers"]');
    expect(q('[data-requests-override-group="headers"]')!.dataset.requestsOverride).toBe('off');
    expect(q<HTMLInputElement>('[data-requests-row-key]')!.value).toBe('x-base');
    await click('[data-requests-send]');
    expect(runArgs()).toEqual([expect.objectContaining({ id: 'orders/create-order', scenario: 'Empty cart' })]);
    expect(q('[data-requests-run-scenario]')!.textContent).toBe('Empty cart');
  });

  it('sends the request itself, with no scenario, on Default', async () => {
    await mount();
    await openOrder();
    await click('[data-requests-send]');
    expect(runArgs()[0].scenario).toBeUndefined();
  });

  it('remembers the scenario per request and selects it again on reopen', async () => {
    await mount();
    await openOrder();
    await change('[data-requests-scenario]', 'Big order');
    await open('ping');
    expect(q('[data-requests-scenario]')).not.toBeNull();
    await openOrder();
    expect(q<HTMLSelectElement>('[data-requests-scenario]')!.value).toBe('Big order');
  });

  it('writes an edit under a scenario into that scenario only, and reset removes the override', async () => {
    await mount();
    await openOrder();
    await change('[data-requests-scenario]', 'Empty cart');
    await click('[data-requests-tab="headers"]');
    await click('[data-requests-row-add]');
    const rows = qa('[data-requests-rows="headers"] [data-requests-row-key]');
    expect(rows.map((r) => (r as HTMLInputElement).value)).toEqual(['x-base', '']);
    await type('[data-requests-rows="headers"] > div:nth-of-type(2) [data-requests-row-key]', 'x-new');
    expect(q('[data-requests-override-group="headers"]')!.dataset.requestsOverride).toBe('on');

    // Default is untouched.
    await change('[data-requests-scenario]', 'Default');
    expect(qa('[data-requests-rows="headers"] [data-requests-row-key]').map((r) => (r as HTMLInputElement).value)).toEqual(['x-base']);

    await change('[data-requests-scenario]', 'Empty cart');
    await click('[data-requests-save]');
    const first = (calls('requests_save')[0].request as SavedRequest);
    expect(first.headers).toEqual({ 'x-base': 'yes' });
    expect(first.scenarios![0].headers).toEqual({ 'x-base': 'yes', 'x-new': '' });
    expect(first.scenarios![0].body).toEqual({ type: 'json', json: { sku: 'a', qty: 0 } });
    expect(first.scenarios![1]).toEqual(saved['orders/create-order'].scenarios![1]);

    await click('[data-requests-scenario-reset="headers"]');
    expect(q('[data-requests-override-group="headers"]')!.dataset.requestsOverride).toBe('off');
    expect(qa('[data-requests-rows="headers"] [data-requests-row-key]').map((r) => (r as HTMLInputElement).value)).toEqual(['x-base']);
    await click('[data-requests-save]');
    const second = (calls('requests_save')[1].request as SavedRequest);
    expect(second.scenarios![0]).toEqual({ name: 'Empty cart', body: { type: 'json', json: { sku: 'a', qty: 0 } } });
  });

  it('creates a blank scenario that inherits everything, and refuses "Default" and duplicates', async () => {
    await mount();
    await openOrder();
    await click('[data-requests-scenario-new]');
    await type('[data-requests-scenario-name]', 'default');
    await click('[data-requests-scenario-blank]');
    expect(q('[data-requests-scenario-error]')!.textContent).toContain('Default');
    await type('[data-requests-scenario-name]', 'empty cart');
    await click('[data-requests-scenario-blank]');
    expect(q('[data-requests-scenario-error]')!.textContent).toContain('already has');
    await type('[data-requests-scenario-name]', 'Guest');
    await click('[data-requests-scenario-blank]');
    expect(q<HTMLSelectElement>('[data-requests-scenario]')!.value).toBe('Guest');
    await click('[data-requests-save]');
    expect((calls('requests_save')[0].request as SavedRequest).scenarios!.at(-1)).toEqual({ name: 'Guest' });
  });

  it('creates a scenario from the current values', async () => {
    await mount();
    await openOrder();
    await click('[data-requests-scenario-new]');
    await type('[data-requests-scenario-name]', 'Copy of base');
    await click('[data-requests-scenario-from-current]');
    await click('[data-requests-save]');
    const s = (calls('requests_save')[0].request as SavedRequest).scenarios!.at(-1)!;
    expect(s).toEqual({ name: 'Copy of base', headers: { 'x-base': 'yes' }, body: { type: 'json', json: { sku: 'a', qty: 2 } } });
  });

  it('duplicates, renames and deletes the selected scenario (delete asks first)', async () => {
    await mount();
    await openOrder();
    expect(q<HTMLButtonElement>('[data-requests-scenario-delete]')!.disabled).toBe(true);
    await change('[data-requests-scenario]', 'Big order');
    await click('[data-requests-scenario-duplicate]');
    expect(q<HTMLSelectElement>('[data-requests-scenario]')!.value).toBe('Big order copy');
    await click('[data-requests-scenario-rename]');
    await type('[data-requests-scenario-name]', 'Bulk');
    await click('[data-requests-scenario-rename-ok]');
    expect(q<HTMLSelectElement>('[data-requests-scenario]')!.value).toBe('Bulk');
    await click('[data-requests-scenario-delete]');
    expect(q('[data-requests-scenario-delete-confirm]')).not.toBeNull();
    await click('[data-requests-scenario-delete-yes]');
    expect([...q<HTMLSelectElement>('[data-requests-scenario]')!.options].map((o) => o.value)).toEqual(['Default', 'Empty cart', 'Big order']);
    expect(q<HTMLSelectElement>('[data-requests-scenario]')!.value).toBe('Default');
  });
});

describe('folders', () => {
  const arranged: RequestsOrder = {
    version: 1, folders: ['orders', 'archive'],
    items: { '': ['ping'], orders: ['orders/list', 'orders/create-order'], archive: [] },
  };

  it('renders the list in the order of requests_order_get, empty folders included', async () => {
    order = arranged;
    await mount();
    expect(calls('requests_order_get')).toEqual([{ project: '/work/shop' }]);
    expect(itemIds()).toEqual(['ping', 'orders/list', 'orders/create-order']);
    expect(folderIds()).toEqual(['orders', 'archive']);
    expect(q('[data-requests-folder="archive"] [data-requests-folder-empty]')).not.toBeNull();
  });

  it('creates a folder with a name Rust accepts', async () => {
    await mount();
    await click('[data-requests-new-folder]');
    await type('[data-requests-new-folder-name]', 'My Folder');
    expect(q<HTMLInputElement>('[data-requests-new-folder-name]')!.value).toBe('my-folder');
    await click('[data-requests-new-folder-create]');
    expect(calls('requests_folder_create')).toEqual([{ project: '/work/shop', folder: 'my-folder' }]);
    expect(q('[data-requests-new-folder-form]')).toBeNull();
  });

  it('renames a folder and the open request follows', async () => {
    order = arranged;
    await mount();
    await openOrder();
    await click('[data-requests-folder-rename="orders"]');
    await type('[data-requests-folder-rename-input]', 'Sales');
    await key('[data-requests-folder-rename-input]', 'Enter');
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'orders', to: 'sales' }]);
    expect(store.requestsDraft().id).toBe('sales/create-order');
  });

  it('deletes an empty folder after asking, and a full one with its requests', async () => {
    order = arranged;
    await mount();
    await click('[data-requests-folder-delete="archive"]');
    expect(q('[data-requests-folder-delete-confirm]')!.textContent).toContain('archive');
    await click('[data-requests-folder-delete-yes]');
    expect(calls('requests_folder_delete')).toEqual([{ project: '/work/shop', folder: 'archive', deleteRequests: false }]);

    await click('[data-requests-folder-delete="orders"]');
    expect(q('[data-requests-folder-delete-confirm]')!.textContent).toContain('2');
    expect(q('[data-requests-folder-delete-yes]')!.textContent).toContain('2');
    await click('[data-requests-folder-delete-yes]');
    expect(calls('requests_folder_delete')[1]).toEqual({ project: '/work/shop', folder: 'orders', deleteRequests: true });
  });

  it('collapses a folder and remembers it', async () => {
    order = arranged;
    await mount();
    await click('[data-requests-folder-toggle="orders"]');
    expect(itemIds()).toEqual(['ping']);
    expect(JSON.parse(localStorage.getItem('astral.requests.collapsed./work/shop')!)).toEqual(['orders']);
    await click('[data-requests-folder-toggle="orders"]');
    expect(itemIds()).toEqual(['ping', 'orders/list', 'orders/create-order']);
  });

  it('moves a request to a folder from the keyboard menu', async () => {
    order = arranged;
    await mount();
    await click('[data-requests-move="ping"]');
    expect(qa('[data-requests-move-item]').map((e) => e.dataset.requestsMoveItem)).toEqual(['orders', 'archive']);
    await click('[data-requests-move-item="archive"]');
    expect(calls('requests_move')).toEqual([{ project: '/work/shop', id: 'ping', folder: 'archive' }]);
  });

  it('moves a request to the top level from its folder', async () => {
    order = arranged;
    await mount();
    await click('[data-requests-move="orders/list"]');
    await click('[data-requests-move-item="(top)"]');
    expect(calls('requests_move')).toEqual([{ project: '/work/shop', id: 'orders/list', folder: null }]);
  });

  it('moves a request by dropping it on a folder', async () => {
    order = arranged;
    await mount();
    fire(q('[data-requests-row="ping"]'), 'dragstart');
    fire(q('[data-requests-folder-head="archive"]'), 'dragover');
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    expect(calls('requests_move')).toEqual([{ project: '/work/shop', id: 'ping', folder: 'archive' }]);
  });

  it('reorders requests inside a folder with requests_order_set', async () => {
    order = arranged;
    await mount();
    fire(q('[data-requests-row="orders/list"]'), 'dragstart');
    fire(q('[data-requests-row="orders/create-order"]'), 'dragover');
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    expect(calls('requests_move')).toEqual([]);
    const sent = calls('requests_order_set')[0].order as RequestsOrder;
    expect(sent.items.orders).toEqual(['orders/create-order', 'orders/list']);
    expect(sent.items['']).toEqual(['ping']);
    expect(sent.folders).toEqual(['orders', 'archive']);
  });

  it('reorders folders by dropping one on another', async () => {
    order = arranged;
    await mount();
    fire(q('[data-requests-folder-head="orders"]'), 'dragstart');
    fire(q('[data-requests-folder-head="archive"]'), 'dragover'); // clientY 0 is not the upper half: after "archive"
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    const sent = calls('requests_order_set')[0].order as RequestsOrder;
    expect(sent.folders).toEqual(['archive', 'orders']);
    expect(sent.items.orders).toEqual(['orders/list', 'orders/create-order']);
  });

  it('shows a refusal such as a name collision and keeps the list', async () => {
    order = arranged;
    moveImpl = async () => { throw 'a request named "orders/ping" already exists'; };
    await mount();
    await click('[data-requests-move="ping"]');
    await click('[data-requests-move-item="orders"]');
    expect(q('[data-requests-organize-error]')!.textContent).toContain('already exists');
    expect(itemIds()).toEqual(['ping', 'orders/list', 'orders/create-order']);
  });

  it('shows a folder rename refusal', async () => {
    order = arranged;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_folder_rename') throw 'folder "sales" already exists';
      return mockedDefault(cmd, args);
    });
    await mount();
    await click('[data-requests-folder-rename="orders"]');
    await type('[data-requests-folder-rename-input]', 'sales');
    await key('[data-requests-folder-rename-input]', 'Enter');
    expect(q('[data-requests-organize-error]')!.textContent).toContain('already exists');
  });
});

// The default mock, reachable from a test that overrides one command.
const mockedDefault = async (cmd: string, args: Record<string, unknown>): Promise<unknown> => {
  const keep = invoke.getMockImplementation();
  mockIpc();
  const impl = invoke.getMockImplementation()!;
  invoke.mockImplementation(keep!);
  return impl(cmd, args);
};

describe('collections', () => {
  const finished = (over: Partial<RequestCollectionRun> = {}): RequestCollectionRun => ({
    collection: 'smoke', name: 'Smoke', env: 'local', startedAt: 1, totalMs: 123, passed: 1, failed: 1, skipped: 0,
    items: [
      { id: 'ping', name: 'Ping', runId: 'rq-9', status: 200, passed: true, ms: 12 },
      { id: 'orders/create-order', name: 'Create order', scenario: 'Empty cart', status: 500, passed: false, ms: 30, error: 'expected 201, got 500' },
    ],
    ...over,
  });
  const emit = async (payload: unknown) => {
    for (const l of [...listeners]) l({ payload });
    await settle();
  };
  const openSmoke = async () => {
    await mount();
    await click('[data-requests-view="collections"]');
    await click('[data-requests-collection-open="smoke"]');
  };

  it('lists collections and opens one with its items and their scenarios', async () => {
    await openSmoke();
    expect(qa('[data-requests-collection-row]').map((e) => e.dataset.requestsCollectionRow)).toEqual(['smoke']);
    expect(qa('[data-requests-collection-item]').map((e) => e.dataset.requestsCollectionItemId)).toEqual(['ping', 'orders/create-order']);
    const selects = qa('[data-requests-collection-item-scenario]') as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual(['', 'Empty cart']);
    expect([...selects[1].options].map((o) => o.value)).toEqual(['', 'Empty cart', 'Big order']);
  });

  it('creates a collection', async () => {
    await mount();
    await click('[data-requests-view="collections"]');
    await click('[data-requests-collection-new]');
    await type('[data-requests-collection-name]', 'Checkout smoke');
    await click('[data-requests-collection-create]');
    expect(calls('requests_collection_save')[0]).toEqual(expect.objectContaining({ project: '/work/shop', collection: expect.objectContaining({ name: 'Checkout smoke', items: [] }) }));
  });

  it('adds a request from the picker, toggles stop on failure and removes an item, each written at once', async () => {
    await openSmoke();
    await click('[data-requests-collection-add-toggle]');
    await click('[data-requests-collection-pick="orders/list"]');
    expect((calls('requests_collection_save').at(-1)!.collection as RequestCollection).items.map((i) => i.id)).toEqual(['ping', 'orders/create-order', 'orders/list']);
    expect(calls('requests_collection_save').at(-1)).toEqual(expect.objectContaining({ id: 'smoke', replace: true }));
    await click('[data-requests-collection-stop]');
    expect((calls('requests_collection_save').at(-1)!.collection as RequestCollection).stopOnFailure).toBe(true);
    await click('[data-requests-collection-remove="0"]');
    expect((calls('requests_collection_save').at(-1)!.collection as RequestCollection).items.map((i) => i.id)).toEqual(['orders/create-order', 'orders/list']);
  });

  it('changes an item scenario and reorders by drag and drop', async () => {
    await openSmoke();
    await change('[data-requests-collection-item="0"] [data-requests-collection-item-scenario]', '');
    fire(q('[data-requests-collection-item="1"]'), 'dragstart');
    fire(q('[data-requests-collection-item="0"]'), 'dragover');
    fire(q('[data-requests-collection-item="0"]'), 'dragover');
    // clientY 0 is the lower half: "after item 0" is where item 1 already is.
    fire(q('[data-requests-collection-items]'), 'drop');
    await settle();
    expect((calls('requests_collection_save').at(-1)!.collection as RequestCollection).items.map((i) => i.id)).toEqual(['ping', 'orders/create-order']);
  });

  it('runs on the panel env, shows each item as its progress event arrives, then the summary', async () => {
    let finish!: (r: RequestCollectionRun) => void;
    collectionRun = () => new Promise((res) => { finish = res; });
    await openSmoke();
    await click('[data-requests-collection-run]');
    expect(calls('requests_collection_run')).toEqual([{ project: '/work/shop', id: 'smoke', env: 'local' }]);
    expect(qa('[data-requests-collection-status]').map((e) => e.dataset.requestsCollectionStatus)).toEqual(['run', 'wait']);
    expect(q('[data-requests-collection-run]')).toBeNull();
    expect(q('[data-requests-collection-cancel]')).not.toBeNull();

    await emit({ collection: 'smoke', index: 0, total: 2, item: finished().items[0] });
    expect(qa('[data-requests-collection-status]').map((e) => e.dataset.requestsCollectionStatus)).toEqual(['pass', 'run']);
    await emit({ collection: 'smoke', index: 1, total: 2, item: finished().items[1] });
    expect(qa('[data-requests-collection-status]').map((e) => e.dataset.requestsCollectionStatus)).toEqual(['pass', 'fail']);
    expect(q('[data-requests-collection-item="1"] [data-requests-collection-item-error]')!.textContent).toBe('expected 201, got 500');
    expect(q('[data-requests-collection-summary]')).toBeNull();

    finish(finished());
    await settle();
    expect(q('[data-requests-collection-summary]')!.textContent).toContain('1 passed, 1 failed, 0 skipped in 123 ms');
    expect(q('[data-requests-collection-run]')).not.toBeNull();
    expect(listeners.length).toBe(0);
  });

  it('marks skipped items and a cancelled run', async () => {
    collectionRun = async () => finished({
      passed: 0, failed: 1, skipped: 1, cancelled: true,
      items: [
        { id: 'ping', name: 'Ping', status: 500, passed: false, ms: 5 },
        { id: 'orders/create-order', name: 'Create order', passed: false, skipped: true },
      ],
    });
    await openSmoke();
    await click('[data-requests-collection-run]');
    expect(qa('[data-requests-collection-status]').map((e) => e.dataset.requestsCollectionStatus)).toEqual(['fail', 'skip']);
    expect(q('[data-requests-collection-summary]')!.textContent).toContain('0 passed, 1 failed, 1 skipped');
    expect(q('[data-requests-collection-cancelled]')).not.toBeNull();
  });

  it('Cancel calls requests_collection_cancel for the running collection', async () => {
    let finish!: (r: RequestCollectionRun) => void;
    collectionRun = () => new Promise((res) => { finish = res; });
    await openSmoke();
    await click('[data-requests-collection-run]');
    await click('[data-requests-collection-cancel]');
    expect(calls('requests_collection_cancel')).toEqual([{ project: '/work/shop', id: 'smoke' }]);
    finish(finished({ cancelled: true }));
    await settle();
  });

  it('shows a run that failed to start as an error and lets it run again', async () => {
    collectionRun = async () => { throw 'a run of this collection is already going'; };
    await openSmoke();
    await click('[data-requests-collection-run]');
    expect(q('[data-requests-collection-run-error]')!.textContent).toContain('already going');
    expect(q('[data-requests-collection-run]')).not.toBeNull();
  });

  it('clicking an item result opens its run in the response view', async () => {
    collectionRun = async () => finished();
    await openSmoke();
    await click('[data-requests-collection-run]');
    await click('[data-requests-collection-item="0"] [data-requests-collection-item-open]');
    expect(calls('requests_get').at(-1)).toEqual({ project: '/work/shop', id: 'ping' });
    expect(calls('requests_run_get')).toEqual([{ runId: 'rq-9' }]);
    expect(q('[data-requests-editor]')).not.toBeNull();
    expect(q('[data-requests-band]')).not.toBeNull();
  });

  it('clicking an item with no run opens the request, on its scenario', async () => {
    await openSmoke();
    await click('[data-requests-collection-item="1"] [data-requests-collection-item-open]');
    expect(calls('requests_run_get')).toEqual([]);
    expect(store.requestsDraft().id).toBe('orders/create-order');
    expect(q<HTMLSelectElement>('[data-requests-scenario]')!.value).toBe('Empty cart');
  });

  it('flags an item whose request no longer exists', async () => {
    collection = { ...collection, items: [{ id: 'gone/request' }] };
    await openSmoke();
    expect(q('[data-requests-collection-missing]')).not.toBeNull();
  });
});
