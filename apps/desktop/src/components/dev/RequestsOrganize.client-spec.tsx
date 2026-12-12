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
// The folder menus and the Save dialog are portaled to document.body, so lookups start at the document.
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T | null;
const qa = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const click = async (sel: string) => {
  const el = q<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  el.click();
  await settle();
};
/** Opens a folder's `⋯` menu and picks one of its items. */
const folderAct = async (path: string, item: 'rename' | 'delete' | 'move' | 'subfolder') => {
  await click(`[data-requests-folder-menu="${path}"]`);
  await click(`[data-requests-folder-${item}="${path}"]`);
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
/** Every element is 30px tall at the top of the page, so `y` is the pointer's place in the row: 25 is its lower part. */
const fire = (el: Element | null, type: string, y = 25) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { setData() {}, effectAllowed: '', dropEffect: '' }, clientY: y });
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

saved['orders/admin/purge'] = { version: 1, name: 'Purge', method: 'POST', url: '{{baseUrl}}/api/purge' };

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
let cancelAnswer: () => boolean;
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
      case 'requests_collection_save': collection = args.collection as RequestCollection; return { id: (args.id as string) ?? 'smoke', path: 'p', summary: 's' };
      case 'requests_collection_run': return collectionRun();
      case 'requests_collection_cancel': return cancelAnswer();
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
  // Every element is 200px wide except the panel itself, which must read as a wide panel (the list column inline).
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const w = this.hasAttribute('data-requests-panel') ? 1000 : 200;
    return { x: 0, y: 0, top: 0, left: 0, bottom: 30, right: w, width: w, height: 30, toJSON: () => ({}) };
  });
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
  cancelAnswer = () => true;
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

  it('shows a scenario an agent added on disk when the window regains focus, unless there are unsaved edits', async () => {
    const before = saved['orders/create-order'];
    try {
      await mount();
      await openOrder();
      saved['orders/create-order'] = { ...before, scenarios: [...before.scenarios!, { name: 'Missing sku', body: { type: 'json', json: { qty: 1 } } }] };
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect([...q<HTMLSelectElement>('[data-requests-scenario]')!.options].map((o) => o.value)).toEqual(['Default', 'Empty cart', 'Big order', 'Missing sku']);
      // An unsaved edit is never replaced by the file.
      await click('[data-requests-tab="body"]');
      await type('[data-requests-body]', '{"sku":"mine"}');
      saved['orders/create-order'] = before;
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(q<HTMLTextAreaElement>('[data-requests-body]')!.value).toContain('mine');
      expect([...q<HTMLSelectElement>('[data-requests-scenario]')!.options].map((o) => o.value)).toContain('Missing sku');
    } finally {
      saved['orders/create-order'] = before;
    }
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
    await folderAct('orders', 'rename');
    await type('[data-requests-folder-rename-input]', 'Sales');
    await key('[data-requests-folder-rename-input]', 'Enter');
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'orders', to: 'sales' }]);
    expect(store.requestsDraft().id).toBe('sales/create-order');
  });

  it('deletes an empty folder after asking, and a full one with its requests', async () => {
    order = arranged;
    await mount();
    await folderAct('archive', 'delete');
    expect(q('[data-requests-folder-delete-confirm]')!.textContent).toContain('archive');
    await click('[data-requests-folder-delete-yes]');
    expect(calls('requests_folder_delete')).toEqual([{ project: '/work/shop', folder: 'archive', deleteRequests: false }]);

    await folderAct('orders', 'delete');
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

  it('drops in place send nothing: on its own row, or right after the row above', async () => {
    order = arranged;
    await mount();
    // Own row, lower half then upper half.
    fire(q('[data-requests-row="orders/list"]'), 'dragstart');
    fire(q('[data-requests-row="orders/list"]'), 'dragover', 25);
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    fire(q('[data-requests-row="orders/list"]'), 'dragstart');
    fire(q('[data-requests-row="orders/list"]'), 'dragover', 5);
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    // "orders/create-order" is after "orders/list": its upper half is the slot list already holds.
    fire(q('[data-requests-row="orders/list"]'), 'dragstart');
    fire(q('[data-requests-row="orders/create-order"]'), 'dragover', 5);
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    // A folder dropped on its own position.
    fire(q('[data-requests-folder-head="orders"]'), 'dragstart');
    fire(q('[data-requests-folder-head="orders"]'), 'dragover', 5);
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    fire(q('[data-requests-folder-head="orders"]'), 'dragstart');
    fire(q('[data-requests-folder-head="archive"]'), 'dragover', 5); // before archive: where orders already is
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
    expect(calls('requests_order_set')).toEqual([]);
    expect(calls('requests_move')).toEqual([]);
  });

  it('reorders folders by dropping one on another', async () => {
    order = arranged;
    await mount();
    fire(q('[data-requests-folder-head="orders"]'), 'dragstart');
    fire(q('[data-requests-folder-head="archive"]'), 'dragover'); // the lower part of "archive": after it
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
    await folderAct('orders', 'rename');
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

describe('folder row menu and inline new folder', () => {
  const arranged: RequestsOrder = {
    version: 1, folders: ['orders', 'archive'],
    items: { '': ['ping'], orders: ['orders/list', 'orders/create-order'], archive: [] },
  };
  const head = (path: string) => `[data-requests-folder-head="${path}"]`;

  it('shows one more button with a tooltip, and the count after it at the end of the row', async () => {
    order = arranged;
    await mount();
    const row = q(head('orders'))!;
    const more = row.querySelector<HTMLButtonElement>('[data-requests-folder-menu]')!;
    expect(more.getAttribute('aria-label')).toBe('Folder actions');
    expect(more.title).toBe('Folder actions');
    expect(row.querySelectorAll('button.rq-ib')).toHaveLength(1);
    const count = row.querySelector('[data-requests-folder-count]')!;
    expect(more.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(count.parentElement).toBe(row);
    expect(row.lastElementChild).toBe(count);
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
  });

  it('opens the menu with the four actions, and closes it on Escape, outside click and after an action', async () => {
    order = arranged;
    await mount();
    await click('[data-requests-folder-menu="orders"]');
    const menu = q('[data-requests-folder-actions-menu="orders"]')!;
    expect(menu.getAttribute('role')).toBe('menu');
    expect(qa('[data-requests-folder-actions-menu] [role="menuitem"]').map((e) => e.textContent)).toEqual(['New subfolder', 'Rename folder', 'Move folder to…', 'Delete folder']);
    expect(q('[data-requests-folder-menu="orders"]')!.getAttribute('aria-expanded')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    await click('[data-requests-folder-menu="orders"]');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    await click('[data-requests-folder-menu="orders"]');
    await click('[data-requests-folder-rename="orders"]');
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    expect(q('[data-requests-folder-rename-input]')).not.toBeNull();
  });

  it('runs Move folder to… from the menu', async () => {
    order = arranged;
    await mount();
    await folderAct('archive', 'move');
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    await click('[data-requests-folder-move-item="orders"]');
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'archive', to: 'orders/archive' }]);
  });

  it('confirms the delete inside the menu, and Cancel leaves the folder', async () => {
    order = arranged;
    await mount();
    await folderAct('orders', 'delete');
    const menu = q('[data-requests-folder-actions-menu="orders"]')!;
    expect(menu.querySelector('[data-requests-folder-delete-confirm]')!.textContent).toContain('2 requests (including subfolders)');
    expect(calls('requests_folder_delete')).toEqual([]);
    await click('[data-requests-folder-delete-no]');
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    expect(calls('requests_folder_delete')).toEqual([]);
    await folderAct('orders', 'delete');
    await click('[data-requests-folder-delete-yes]');
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    expect(calls('requests_folder_delete')).toEqual([{ project: '/work/shop', folder: 'orders', deleteRequests: true }]);
  });

  it('creates a folder inline on Enter, at the top of the tree, with no coloured Create button', async () => {
    order = arranged;
    await mount();
    expect(q('[data-requests-new-folder]')!.getAttribute('aria-label')).toBe('New folder');
    await click('[data-requests-new-folder]');
    const form = q('[data-requests-tree] [data-requests-new-folder-form]')!;
    expect(form).not.toBeNull();
    expect(form.querySelector('[data-requests-new-folder-create]')!.getAttribute('aria-label')).toBe('Create folder');
    expect(form.querySelector('[data-requests-new-folder-cancel]')!.getAttribute('aria-label')).toBe('Cancel new folder');
    await type('[data-requests-new-folder-name]', 'Tools');
    await key('[data-requests-new-folder-name]', 'Enter');
    expect(calls('requests_folder_create')).toEqual([{ project: '/work/shop', folder: 'tools' }]);
    expect(q('[data-requests-new-folder-form]')).toBeNull();
  });

  it('cancels the inline folder on Escape, on the cross, and when it is left empty', async () => {
    order = arranged;
    await mount();
    await click('[data-requests-new-folder]');
    await type('[data-requests-new-folder-name]', 'tools');
    await key('[data-requests-new-folder-name]', 'Escape');
    expect(q('[data-requests-new-folder-form]')).toBeNull();
    await click('[data-requests-new-folder]');
    await click('[data-requests-new-folder-cancel]');
    expect(q('[data-requests-new-folder-form]')).toBeNull();
    await click('[data-requests-new-folder]');
    q<HTMLInputElement>('[data-requests-new-folder-name]')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    q<HTMLInputElement>('[data-requests-new-folder-name]')!.dispatchEvent(new Event('blur'));
    await settle();
    expect(q('[data-requests-new-folder-form]')).toBeNull();
    expect(calls('requests_folder_create')).toEqual([]);
  });

  it('puts the new subfolder row under its parent and shows a refusal as a line under the row', async () => {
    order = arranged;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_folder_create') throw 'folder "orders/dup" already exists';
      return mockedDefault(cmd, args);
    });
    await mount();
    await folderAct('orders', 'subfolder');
    const form = q('[data-requests-folder="orders"] [data-requests-subfolder-form="orders"]')!;
    expect(form).not.toBeNull();
    expect(head('orders') && q(head('orders'))!.nextElementSibling).toBe(form);
    await type('[data-requests-subfolder-form="orders"] [data-requests-new-folder-name]', 'dup');
    await key('[data-requests-subfolder-form="orders"] [data-requests-new-folder-name]', 'Enter');
    expect(q('[data-requests-new-folder-error]')!.textContent).toContain('already exists');
    expect(q('[data-requests-organize-error]')).toBeNull();
    expect(q('[data-requests-subfolder-form="orders"]')).not.toBeNull();
  });
});

describe('nested folders', () => {
  const nestedBriefs: RequestBrief[] = [
    { id: 'ping', name: 'Ping', method: 'GET', url: '/', transport: 'auto', summary: 'ping', scenarios: [] },
    { id: 'orders/list', name: 'List orders', method: 'GET', url: '/', transport: 'auto', summary: 'orders/list', scenarios: [] },
    { id: 'orders/admin/purge', name: 'Purge', method: 'POST', url: '/', transport: 'auto', summary: 'orders/admin/purge', scenarios: [] },
    { id: 'orders/admin/audit/log', name: 'Audit log', method: 'GET', url: '/', transport: 'auto', summary: 'orders/admin/audit/log', scenarios: [] },
    { id: 'archive/old', name: 'Old', method: 'GET', url: '/', transport: 'auto', summary: 'archive/old', scenarios: [] },
  ];
  const nestedOrder: RequestsOrder = {
    version: 1,
    folders: ['orders', 'orders/admin', 'orders/admin/audit', 'orders/zeta', 'archive'],
    items: { '': ['ping'], orders: ['orders/list'], 'orders/admin': ['orders/admin/purge'], 'orders/admin/audit': ['orders/admin/audit/log'], 'orders/zeta': [], archive: ['archive/old'] },
  };
  const head = (path: string) => `[data-requests-folder-head="${path}"]`;
  const dragFolder = (from: string, over: string, y: number) => {
    fire(q(head(from)), 'dragstart');
    fire(q(head(over)), 'dragover', y);
  };
  const dropOnTree = async () => {
    fire(q('[data-requests-tree]'), 'drop');
    await settle();
  };
  beforeEach(() => {
    briefList = nestedBriefs;
    order = nestedOrder;
  });

  it('renders folders under their parent with a request count of the subtree', async () => {
    await mount();
    expect(folderIds()).toEqual(['orders', 'orders/admin', 'orders/admin/audit', 'orders/zeta', 'archive']);
    expect(qa('[data-requests-folder]').filter((e) => e.dataset.requestsFolder).map((e) => e.dataset.requestsDepth)).toEqual(['1', '2', '3', '2', '1']);
    expect(qa('[data-requests-folder-head]').map((e) => e.querySelector('[data-requests-folder-name]')!.textContent)).toEqual(['orders', 'admin', 'audit', 'zeta', 'archive']);
    expect(qa('[data-requests-folder-head]').map((e) => e.querySelector('[data-requests-folder-count]')!.textContent)).toEqual(['3', '2', '1', '0', '1']);
    expect(itemIds()).toEqual(['ping', 'orders/list', 'orders/admin/purge', 'orders/admin/audit/log', 'archive/old']);
    // A level-3 folder sits inside the level-2 one, which sits inside the level-1 one.
    expect(q('[data-requests-folder="orders"] [data-requests-folder="orders/admin"] [data-requests-folder="orders/admin/audit"] [data-requests-item="orders/admin/audit/log"]')).not.toBeNull();
  });

  it('disables New subfolder at level 3 and creates a subfolder under its parent', async () => {
    await mount();
    await click('[data-requests-folder-menu="orders/admin/audit"]');
    expect(q<HTMLButtonElement>('[data-requests-folder-subfolder="orders/admin/audit"]')!.disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-requests-folder-subfolder="orders/admin/audit"]')!.title).toBe('Folders nest at most 3 levels');
    await click('[data-requests-folder-menu="orders/admin"]');
    expect(q<HTMLButtonElement>('[data-requests-folder-subfolder="orders/admin"]')!.disabled).toBe(false);
    await click('[data-requests-folder-subfolder="orders/admin"]');
    await type('[data-requests-subfolder-form="orders/admin"] [data-requests-new-folder-name]', 'Extra Stuff');
    await click('[data-requests-subfolder-form="orders/admin"] [data-requests-new-folder-create]');
    expect(calls('requests_folder_create')).toEqual([{ project: '/work/shop', folder: 'orders/admin/extra-stuff' }]);
  });

  it('the top New folder creates at the top level', async () => {
    await mount();
    await click('[data-requests-new-folder]');
    await type('[data-requests-new-folder-form]:not([data-requests-subfolder-form]) [data-requests-new-folder-name]', 'tools');
    await click('[data-requests-new-folder-form]:not([data-requests-subfolder-form]) [data-requests-new-folder-create]');
    expect(calls('requests_folder_create')).toEqual([{ project: '/work/shop', folder: 'tools' }]);
  });

  it('renames only the last segment and the open request follows the subtree', async () => {
    await mount();
    await open('orders/admin/purge');
    await folderAct('orders/admin', 'rename');
    expect(q<HTMLInputElement>('[data-requests-folder-rename-input]')!.value).toBe('admin');
    await type('[data-requests-folder-rename-input]', 'Ops');
    await key('[data-requests-folder-rename-input]', 'Enter');
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'orders/admin', to: 'orders/ops' }]);
    expect(store.requestsDraft().id).toBe('orders/ops/purge');
  });

  it('moving a folder with the open request under another folder rewrites its id', async () => {
    await mount();
    await open('orders/admin/purge');
    fire(q(head('orders')), 'dragstart');
    await settle();
    fire(q(head('archive')), 'dragover', 15);
    // orders holds three levels: it cannot go under archive.
    expect(q(head('archive'))!.dataset.drop).toBe('denied');
    fire(q('[data-requests-tree]'), 'dragend');
    await settle();
    fire(q(head('orders/admin')), 'dragstart');
    fire(q(head('archive')), 'dragover', 15);
    expect(q(head('archive'))!.dataset.drop).toBe('into');
    await dropOnTree();
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'orders/admin', to: 'archive/admin' }]);
    expect(store.requestsDraft().id).toBe('archive/admin/purge');
  });

  it('dropping a folder on another folder renames it under that folder', async () => {
    await mount();
    dragFolder('archive', 'orders/admin', 15);
    expect(q(head('orders/admin'))!.dataset.drop).toBe('into');
    await dropOnTree();
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'archive', to: 'orders/admin/archive' }]);
    expect(calls('requests_order_set')).toEqual([]);
  });

  it('dropping a folder on the blank list moves it to the top level', async () => {
    await mount();
    fire(q(head('orders/admin')), 'dragstart');
    await settle();
    expect(q('[data-requests-top-drop]')).not.toBeNull();
    fire(q('[data-requests-tree]'), 'dragover');
    await dropOnTree();
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'orders/admin', to: 'admin' }]);
  });

  it('does not call IPC for a drop into a descendant, into itself or too deep, and marks it not allowed', async () => {
    await mount();
    dragFolder('orders', 'orders/admin', 15);
    expect(q(head('orders/admin'))!.dataset.drop).toBe('denied');
    expect(q(head('orders/admin'))!.title).toBe('A folder cannot go inside itself');
    await dropOnTree();
    dragFolder('orders', 'archive', 15);
    expect(q(head('archive'))!.dataset.drop).toBe('denied');
    expect(q(head('archive'))!.title).toBe('Folders nest at most 3 levels');
    await dropOnTree();
    dragFolder('archive', 'orders/admin/audit', 15);
    expect(q(head('orders/admin/audit'))!.dataset.drop).toBe('denied');
    await dropOnTree();
    expect(calls('requests_folder_rename')).toEqual([]);
    expect(calls('requests_order_set')).toEqual([]);
  });

  it('shows what Rust refuses after a drop that looked fine', async () => {
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_folder_rename') throw 'the folder orders/admin/archive already exists: x';
      return mockedDefault(cmd, args);
    });
    await mount();
    dragFolder('archive', 'orders/admin', 15);
    await dropOnTree();
    expect(q('[data-requests-organize-error]')!.textContent).toContain('already exists');
  });

  it('reorders a folder among its siblings with requests_order_set, subfolders going along', async () => {
    await mount();
    dragFolder('orders/admin', 'orders/zeta', 25);
    expect(q(head('orders/zeta'))!.dataset.drop).toBe('after');
    await dropOnTree();
    expect(calls('requests_folder_rename')).toEqual([]);
    const sent = calls('requests_order_set')[0].order as RequestsOrder;
    expect(sent.folders).toEqual(['orders', 'orders/zeta', 'orders/admin', 'orders/admin/audit', 'archive']);
    expect(sent.items['orders/admin/audit']).toEqual(['orders/admin/audit/log']);
  });

  it('moves a request by dropping it on a nested folder', async () => {
    await mount();
    fire(q('[data-requests-row="ping"]'), 'dragstart');
    fire(q(head('orders/admin')), 'dragover');
    await dropOnTree();
    expect(calls('requests_move')).toEqual([{ project: '/work/shop', id: 'ping', folder: 'orders/admin' }]);
  });

  it('lists every folder path, indented, in the request and folder move menus, without invalid targets', async () => {
    await mount();
    await click('[data-requests-move="ping"]');
    expect(qa('[data-requests-move-item]').map((e) => e.dataset.requestsMoveItem)).toEqual(['orders', 'orders/admin', 'orders/admin/audit', 'orders/zeta', 'archive']);
    await click('[data-requests-move="ping"]');
    await folderAct('archive', 'move');
    // archive is a level-1 folder at the top: it can go under levels 1 and 2, not under level 3.
    expect(qa('[data-requests-folder-move-item]').map((e) => e.dataset.requestsFolderMoveItem)).toEqual(['orders', 'orders/admin', 'orders/zeta']);
    await click('[data-requests-folder-move-item="orders/admin"]');
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'archive', to: 'orders/admin/archive' }]);
  });

  it('the folder move menu offers the top level for a nested folder and nothing that breaks the limit', async () => {
    await mount();
    await folderAct('orders/admin', 'move');
    expect(qa('[data-requests-folder-move-item]').map((e) => e.dataset.requestsFolderMoveItem)).toEqual(['(top)', 'archive']);
    await click('[data-requests-folder-move-item="(top)"]');
    expect(calls('requests_folder_rename')).toEqual([{ project: '/work/shop', from: 'orders/admin', to: 'admin' }]);
  });

  it('the delete confirmation counts the requests of the whole subtree', async () => {
    await mount();
    await folderAct('orders', 'delete');
    expect(q('[data-requests-folder-delete-confirm]')!.textContent).toContain('3 requests (including subfolders)');
    expect(q('[data-requests-folder-delete-yes]')!.textContent).toBe('Delete folder and its 3 requests (including subfolders)');
    await click('[data-requests-folder-delete-yes]');
    expect(calls('requests_folder_delete')).toEqual([{ project: '/work/shop', folder: 'orders', deleteRequests: true }]);
  });

  it('closes the open request when its folder is deleted, and shows a partial failure', async () => {
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_folder_delete') {
        briefList = nestedBriefs.filter((b) => !b.id.startsWith('orders/'));
        throw 'the folder orders holds files that are not saved requests: Astral removed 3 request(s) and left those folders in place';
      }
      return mockedDefault(cmd, args);
    });
    await mount();
    await open('orders/admin/purge');
    await folderAct('orders', 'delete');
    await click('[data-requests-folder-delete-yes]');
    expect(q('[data-requests-organize-error]')!.textContent).toContain('left those folders in place');
    expect(store.requestsDraft().id).toBeUndefined();
  });

  it('collapses per folder path and a collapsed parent hides its subfolders', async () => {
    await mount();
    await click('[data-requests-folder-toggle="orders/admin"]');
    expect(itemIds()).toEqual(['ping', 'orders/list', 'archive/old']);
    expect(JSON.parse(localStorage.getItem('astral.requests.collapsed./work/shop')!)).toEqual(['orders/admin']);
    expect(folderIds()).toEqual(['orders', 'orders/admin', 'orders/zeta', 'archive']);
    await click('[data-requests-folder-toggle="orders"]');
    expect(folderIds()).toEqual(['orders', 'archive']);
    await click('[data-requests-folder-toggle="orders"]');
    expect(folderIds()).toEqual(['orders', 'orders/admin', 'orders/zeta', 'archive']);
  });

  it('keeps the collapsed state of a folder that is renamed, with its subfolders', async () => {
    localStorage.setItem('astral.requests.collapsed./work/shop', JSON.stringify(['orders/admin']));
    await mount();
    expect(itemIds()).not.toContain('orders/admin/purge');
    await folderAct('orders', 'rename');
    await type('[data-requests-folder-rename-input]', 'sales');
    await key('[data-requests-folder-rename-input]', 'Enter');
    expect(JSON.parse(localStorage.getItem('astral.requests.collapsed./work/shop')!)).toEqual(['sales/admin']);
  });

  it('filters by a full path and keeps the folders leading to the match', async () => {
    await mount();
    await type('[data-requests-filter]', 'admin/audit');
    expect(folderIds()).toEqual(['orders', 'orders/admin', 'orders/admin/audit']);
    expect(itemIds()).toEqual(['orders/admin/audit/log']);
  });

  it('shows a nested collection item compactly, with the full id in the tooltip, and the picker searches paths', async () => {
    collection = { version: 1, name: 'Smoke', items: [{ id: 'orders/admin/purge' }], stopOnFailure: false };
    await mount();
    await click('[data-requests-view="collections"]');
    await click('[data-requests-collection-open="smoke"]');
    const chip = q('[data-requests-collection-item-path]')!;
    expect(chip.textContent).toBe('…/admin');
    expect(chip.title).toBe('orders/admin/purge');
    await click('[data-requests-collection-add-toggle]');
    await type('[data-requests-collection-pick-filter]', 'admin/audit');
    expect(qa('[data-requests-collection-pick]').map((e) => e.dataset.requestsCollectionPick)).toEqual(['orders/admin/audit/log']);
  });
});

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
    // y 25 is the lower half: "after item 0" is where item 1 already is.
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

  it('a second click on Run while the first is starting starts one run only', async () => {
    let finish!: (r: RequestCollectionRun) => void;
    collectionRun = () => new Promise((res) => { finish = res; });
    await openSmoke();
    const run = q<HTMLButtonElement>('[data-requests-collection-run]')!;
    run.click();
    run.click();
    await settle();
    expect(calls('requests_collection_run')).toHaveLength(1);
    expect(q('[data-requests-collection-run]')).toBeNull();
    finish(finished());
    await settle();
    expect(q<HTMLButtonElement>('[data-requests-collection-run]')!.disabled).toBe(false);
  });

  it('an edit starts from the collection on disk, not from the panel copy', async () => {
    await openSmoke();
    // An agent appended an item on disk while the panel showed the old list.
    collection = { ...collection, items: [...collection.items, { id: 'orders/list' }] };
    await click('[data-requests-collection-stop]');
    const sent = calls('requests_collection_save').at(-1)!.collection as RequestCollection;
    expect(sent.stopOnFailure).toBe(true);
    expect(sent.items.map((i) => i.id)).toEqual(['ping', 'orders/create-order', 'orders/list']);
  });

  it('an edit of an item that is gone from disk writes nothing and shows the fresh list with a notice', async () => {
    await openSmoke();
    collection = { ...collection, items: [{ id: 'orders/list' }] };
    await click('[data-requests-collection-remove="0"]');
    expect(calls('requests_collection_save')).toEqual([]);
    expect(q('[data-requests-collection-notice]')).not.toBeNull();
    expect(qa('[data-requests-collection-item]').map((e) => e.dataset.requestsCollectionItemId)).toEqual(['orders/list']);
  });

  it('re-reads the open collection when the window regains focus', async () => {
    await openSmoke();
    collection = { ...collection, name: 'Smoke v2' };
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(q('[data-requests-collection-title]')!.textContent).toBe('Smoke v2');
  });

  it('a cancel that Rust did not accept is retried once, then the Cancel button is given back', async () => {
    let finish!: (r: RequestCollectionRun) => void;
    collectionRun = () => new Promise((res) => { finish = res; });
    cancelAnswer = () => false;
    await openSmoke();
    await click('[data-requests-collection-run]');
    await click('[data-requests-collection-cancel]');
    expect(calls('requests_collection_cancel')).toHaveLength(1);
    await new Promise((r) => setTimeout(r, collections.CANCEL_RETRY_MS + 80));
    await settle();
    expect(calls('requests_collection_cancel')).toHaveLength(2);
    expect(q<HTMLButtonElement>('[data-requests-collection-cancel]')!.disabled).toBe(false);
    finish(finished());
    await settle();
  });

  it('a cancel accepted on the retry stays cancelling', async () => {
    let finish!: (r: RequestCollectionRun) => void;
    collectionRun = () => new Promise((res) => { finish = res; });
    let n = 0;
    cancelAnswer = () => ++n > 1;
    await openSmoke();
    await click('[data-requests-collection-run]');
    await click('[data-requests-collection-cancel]');
    await new Promise((r) => setTimeout(r, collections.CANCEL_RETRY_MS + 80));
    await settle();
    expect(calls('requests_collection_cancel')).toHaveLength(2);
    expect(q<HTMLButtonElement>('[data-requests-collection-cancel]')!.disabled).toBe(true);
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

/** A rect as `getBoundingClientRect` returns it. */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) }) as DOMRect;

describe('popover anchoring', () => {
  const arranged: RequestsOrder = {
    version: 1, folders: ['orders', 'archive'],
    items: { '': ['ping'], orders: ['orders/list', 'orders/create-order'], archive: [] },
  };
  /** The folder button sits where `at` says; any popover (it has a role) is 224 x 120. */
  const placeButton = (at: DOMRect) =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-requests-panel')) return rect(0, 0, 1000, 600);
      if (this.hasAttribute('data-requests-folder-menu')) return at;
      if (this.getAttribute('role') === 'menu' || this.getAttribute('role') === 'dialog') return rect(0, 0, 224, 120);
      return rect(0, 0, 200, 30);
    });

  it('renders the folder menu in a portal on document.body, right-aligned under the button', async () => {
    order = arranged;
    placeButton(rect(276, 50, 22, 22));
    await mount();
    await click('[data-requests-folder-menu="orders"]');
    const menu = q('[data-requests-folder-actions-menu="orders"]')!;
    expect(menu.parentElement!.parentElement).toBe(document.body);
    expect(host.contains(menu)).toBe(false);
    // Right edge of the menu = right edge of the button (298); top = button bottom (72) + 6.
    expect(menu.style.left).toBe(`${298 - 224}px`);
    expect(menu.style.top).toBe('78px');
    expect(menu.style.position).toBe('fixed');
  });

  it('flips the menu above the button when there is no room below, and keeps it in the window', async () => {
    order = arranged;
    placeButton(rect(276, 700, 22, 22));
    await mount();
    await click('[data-requests-folder-menu="orders"]');
    const menu = q('[data-requests-folder-actions-menu="orders"]')!;
    // 700 - 6 - 120
    expect(menu.style.top).toBe('574px');
    expect(Number.parseInt(menu.style.left, 10)).toBeGreaterThanOrEqual(8);
  });

  it('anchors the delete confirmation the same way and returns focus to the button on Escape', async () => {
    order = arranged;
    placeButton(rect(276, 50, 22, 22));
    await mount();
    await folderAct('orders', 'delete');
    const menu = q('[data-requests-folder-actions-menu="orders"]')!;
    expect(menu.parentElement!.parentElement).toBe(document.body);
    expect(menu.querySelector('[data-requests-folder-delete-confirm]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(q('[data-requests-folder-actions-menu]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-requests-folder-menu="orders"]'));
  });
});

describe('save dialog', () => {
  const nestedBriefs: RequestBrief[] = [
    { id: 'ping', name: 'Ping', method: 'GET', url: '/', transport: 'auto', summary: 'ping', scenarios: [] },
    { id: 'orders/admin/purge', name: 'Purge', method: 'POST', url: '/', transport: 'auto', summary: 'orders/admin/purge', scenarios: [] },
    { id: 'orders/admin/audit/log', name: 'Audit log', method: 'GET', url: '/', transport: 'auto', summary: 'orders/admin/audit/log', scenarios: [] },
    { id: 'archive/old', name: 'Old', method: 'GET', url: '/', transport: 'auto', summary: 'archive/old', scenarios: [] },
  ];
  const nestedOrder = (): RequestsOrder => ({
    version: 1,
    folders: ['orders', 'orders/admin', 'orders/admin/audit', 'archive'],
    items: { '': ['ping'], orders: [], 'orders/admin': ['orders/admin/purge'], 'orders/admin/audit': ['orders/admin/audit/log'], archive: ['archive/old'] },
  });
  const saveCalls = () => invoke.mock.calls.filter((c) => c[0] === 'requests_save').map((c) => c[1] as { folder?: string; id?: string; request: SavedRequest });
  const dialog = () => q('[data-requests-save-dialog]');
  const folderIdsInDialog = () => qa('[data-requests-save-folder]').map((e) => e.dataset.requestsSaveFolder);
  const startNew = async () => {
    briefList = nestedBriefs;
    order = nestedOrder();
    await mount();
    store.newRequest();
    await settle();
    await type('[data-requests-name]', 'Fresh one');
  };

  it('opens from Save on an unsaved request, in a portal, labelled, listing nested folders under Top level', async () => {
    await startNew();
    await click('[data-requests-save]');
    expect(dialog()!.parentElement!.parentElement).toBe(document.body);
    expect(dialog()!.getAttribute('role')).toBe('dialog');
    expect(dialog()!.getAttribute('aria-label')).toBe('Save request');
    expect(folderIdsInDialog()).toEqual(['(top)', 'orders', 'orders/admin', 'orders/admin/audit', 'archive']);
    expect(q<HTMLInputElement>('[data-requests-as-name]')!.value).toBe('Fresh one');
    expect(q('[data-requests-save-as-form]')).toBeNull();
    expect(q('[data-requests-save-folder="(top)"]')!.getAttribute('aria-selected')).toBe('true');
  });

  it('saves into the selected subfolder and shows its path as a breadcrumb', async () => {
    await startNew();
    await click('[data-requests-save-as]');
    await click('[data-requests-save-folder="orders/admin"]');
    expect(q('[data-requests-save-breadcrumb]')!.textContent).toBe('orders › admin');
    await click('[data-requests-as-confirm]');
    expect(saveCalls()).toHaveLength(1);
    expect(saveCalls()[0].folder).toBe('orders/admin');
    expect(saveCalls()[0].request.name).toBe('Fresh one');
    expect(dialog()).toBeNull();
    expect(localStorage.getItem('astral.requests.saveFolder./work/shop')).toBe('orders/admin');
  });

  it('collapses a folder and defaults to the last folder used next time', async () => {
    localStorage.setItem('astral.requests.saveFolder./work/shop', 'archive');
    await startNew();
    await click('[data-requests-save-as]');
    expect(q('[data-requests-save-folder="archive"]')!.getAttribute('aria-selected')).toBe('true');
    await click('[data-requests-save-toggle="orders"]');
    expect(folderIdsInDialog()).toEqual(['(top)', 'orders', 'archive']);
  });

  it('defaults to the folder of the open request for Save as', async () => {
    briefList = nestedBriefs;
    order = nestedOrder();
    await mount();
    await open('orders/admin/purge');
    await click('[data-requests-save-as]');
    expect(q('[data-requests-save-folder="orders/admin"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-requests-save-breadcrumb]')!.textContent).toBe('orders › admin');
  });

  it('plain Save on a saved request writes in place without opening the dialog', async () => {
    briefList = nestedBriefs;
    order = nestedOrder();
    await mount();
    await open('orders/admin/purge');
    await type('[data-requests-name]', 'Purge v2');
    await click('[data-requests-save]');
    expect(dialog()).toBeNull();
    expect(saveCalls()).toHaveLength(1);
    expect(saveCalls()[0].id).toBe('orders/admin/purge');
  });

  it('creates a folder under the selected one, selects it, and saves there', async () => {
    await startNew();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_folder_create') {
        order = { ...order!, folders: [...order!.folders, args.folder as string], items: { ...order!.items, [args.folder as string]: [] } };
        return null;
      }
      return base(cmd, args);
    });
    await click('[data-requests-save-as]');
    await click('[data-requests-save-folder="archive"]');
    await click('[data-requests-save-new-folder]');
    await type('[data-requests-save-new-folder-name]', 'Old Stuff');
    expect(q<HTMLInputElement>('[data-requests-save-new-folder-name]')!.value).toBe('old-stuff');
    await key('[data-requests-save-new-folder-name]', 'Enter');
    expect(calls('requests_folder_create')).toEqual([{ project: '/work/shop', folder: 'archive/old-stuff' }]);
    expect(q('[data-requests-save-folder="archive/old-stuff"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-requests-save-breadcrumb]')!.textContent).toBe('archive › old-stuff');
    await click('[data-requests-as-confirm]');
    expect(saveCalls()[0].folder).toBe('archive/old-stuff');
  });

  it('shows a folder refusal inside the dialog', async () => {
    await startNew();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_folder_create') throw 'folder "archive/dup" already exists';
      return base(cmd, args);
    });
    await click('[data-requests-save-as]');
    await click('[data-requests-save-folder="archive"]');
    await click('[data-requests-save-new-folder]');
    await type('[data-requests-save-new-folder-name]', 'dup');
    await key('[data-requests-save-new-folder-name]', 'Enter');
    expect(q('[data-requests-save-folder-error]')!.textContent).toContain('already exists');
    expect(dialog()).not.toBeNull();
  });

  it('disables New folder at the third level, with the reason', async () => {
    await startNew();
    await click('[data-requests-save-as]');
    await click('[data-requests-save-folder="orders/admin/audit"]');
    const btn = q<HTMLButtonElement>('[data-requests-save-new-folder]')!;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe('Folders nest at most 3 levels');
  });

  it('shows a save refusal in the dialog and keeps it open', async () => {
    await startNew();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_save') throw 'a request named "fresh-one" already exists';
      return base(cmd, args);
    });
    await click('[data-requests-save-as]');
    await click('[data-requests-as-confirm]');
    expect(q('[data-requests-save-error]')!.textContent).toContain('already exists');
    expect(dialog()).not.toBeNull();
  });

  it('Enter in the name saves, Escape closes and focus goes back to the button', async () => {
    await startNew();
    await click('[data-requests-save-as]');
    expect(document.activeElement).toBe(q('[data-requests-as-name]'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(q('[data-requests-save-as]'));
    expect(saveCalls()).toHaveLength(0);

    await click('[data-requests-save-as]');
    q<HTMLFormElement>('[data-requests-save-dialog] form')!.requestSubmit();
    await settle();
    expect(saveCalls()).toHaveLength(1);
  });

  it('Cancel closes without saving', async () => {
    await startNew();
    await click('[data-requests-save-as]');
    await click('[data-requests-as-cancel]');
    expect(dialog()).toBeNull();
    expect(saveCalls()).toHaveLength(0);
  });
});
