// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The Requests panel (#173), rendered for real against a mocked IPC.
 *
 * Pins: the sidebar row exists only with Developer mode on; the list comes from `requests_list`;
 * invalid JSON is flagged with line and column; Send shows the status, the ms and the assertions of
 * the outcome; a repeat shows min, median and p95; an import fills the editor; "Export evidence"
 * sends the panel's rectangle only when the screenshot box is ticked; a secret input is cleared;
 * a response body is text, never markup; a delete asks first; a write on a protected env shows
 * "waiting for your confirmation".
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { RequestsPanel } = await import('./RequestsPanel');
const { default: WorkspaceSidebar } = await import('../panels/WorkspaceSidebar');
const store = await import('../../store/requests');
const dev = await import('../../store/devmcp');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
import type {
  DevMcpStatus, RequestBrief, RequestRecent, RequestRunResult, RequestsProject, SavedRequest,
} from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector(sel) as T | null;
const qa = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
/** The export menu is portaled to document.body, outside the host. */
const qd = <T extends Element = HTMLElement>(sel: string) => document.body.querySelector(sel) as T | null;
const clickDoc = async (sel: string) => {
  const el = qd<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  el.click();
  await settle();
};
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
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);

const setDev = (enabled: boolean) =>
  dev.applyDevMcpStatus({
    settings: { enabled, scope: 'shared', groups: {} },
    listening: enabled, platformSupported: true, connectCommand: 'astral-mcp', clients: [], sharedTabs: [],
  } as unknown as DevMcpStatus);

const project: RequestsProject = {
  root: '/work/shop', name: 'shop', defaultEnv: 'local',
  envs: [
    { name: 'local', baseUrl: 'http://127.0.0.1:4555', origin: 'http://127.0.0.1:4555', protected: false },
    { name: 'prod', baseUrl: 'https://shop.example', origin: 'https://shop.example', protected: true },
  ],
  vars: [{ name: 'apiToken', source: 'keychain', reference: 'shop/apiToken', set: false }],
  envVars: {},
};

const briefs: RequestBrief[] = [
  { id: 'ping', name: 'Ping', method: 'GET', url: '{{baseUrl}}/ping', transport: 'auto', summary: 'ping GET {{baseUrl}}/ping' },
  { id: 'orders/create-order', name: 'Create order', method: 'POST', url: '{{baseUrl}}/api/orders', transport: 'auto', summary: 'orders/create-order POST' },
  { id: 'orders/list', name: 'List orders', method: 'GET', url: '{{baseUrl}}/api/orders', transport: 'auto', summary: 'orders/list GET' },
];

const saved: Record<string, SavedRequest> = {
  ping: { version: 1, name: 'Ping', method: 'GET', url: '{{baseUrl}}/ping', expect: { status: 200 } },
  'orders/create-order': {
    version: 1, name: 'Create order', method: 'POST', url: '{{baseUrl}}/api/orders',
    headers: { authorization: 'Bearer {{apiToken}}' }, body: { type: 'json', json: { sku: 'a', qty: 2 } },
  },
};

const timings = { dns_ms: 1, ttfb_ms: 40, download_ms: 9, total_ms: 50 };
const runResult = (over: Partial<RequestRunResult['outcome']> = {}, top: Partial<RequestRunResult> = {}): RequestRunResult => ({
  runId: 'rq-1',
  headline: 'GET /ping [local] 200 · 50 ms',
  passed: true,
  outcome: {
    request: { method: 'GET', url: 'http://127.0.0.1:4555/ping', path: '/ping', headers: [], body: null },
    env: 'local', transport: 'direct', target: 'local', secret_vars: [],
    samples: [{ ms: 50, status: 200, ok: true, error: null, timings }],
    response: {
      status: 200, headers: [['content-type', 'application/json']], body: '{"ok":true,"items":[1,2]}', binary: false,
      truncated: false, size: 312, redirected: false, location: null, remote_ip: '127.0.0.1',
    },
    timings, stats: null,
    expects: [
      { check: 'status 200', pass: true, detail: 'got 200' },
      { check: 'maxMs 30', pass: false, detail: '50 ms > 30 ms' },
    ],
    error: null, confirmed: false, notes: [],
    ...over,
  },
  ...top,
});

let recents: RequestRecent[] = [];
let runImpl: () => Promise<RequestRunResult>;
const mockIpc = () =>
  invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case 'requests_projects': return [project];
      case 'requests_list': return briefs;
      case 'requests_get': return saved[args.id as string];
      case 'requests_history': return [];
      case 'requests_recents': return recents;
      case 'requests_run': return runImpl();
      default: return null;
    }
  });

const mount = async (ui: () => import('solid-js').JSX.Element) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(ui, host);
  await settle();
};
const open = async (id: string) => click(`[data-requests-item="${id}"]`);

beforeEach(() => {
  setLanguage('en');
  setDev(true);
  store.resetRequestsForTests();
  dataStore.clear();
  invoke.mockReset();
  runImpl = async () => runResult();
  recents = [];
  mockIpc();
  delete (window as unknown as { __pwned?: number }).__pwned;
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  vi.restoreAllMocks();
});

describe('Requests sidebar row', () => {
  it('is absent when Developer mode is off and present when on', async () => {
    setDev(false);
    await mount(() => <WorkspaceSidebar open={true} onClose={() => {}} />);
    expect(q('[data-workspace-requests]')).toBeNull();
    dispose?.();
    host.remove();
    setDev(true);
    await mount(() => <WorkspaceSidebar open={true} onClose={() => {}} />);
    expect(q('[data-workspace-requests]')).not.toBeNull();
  });

  it('does not open the panel when Developer mode is off', () => {
    setDev(false);
    expect(store.openRequestsPanel()).toBe('');
    setDev(true);
    expect(store.openRequestsPanel()).not.toBe('');
    expect(dataStore.panels.some((p) => p.kind === 'requests')).toBe(true);
  });
});

describe('RequestsPanel list and editor', () => {
  it('lists the saved requests from requests_list, grouped by folder', async () => {
    await mount(() => <RequestsPanel />);
    expect(calls('requests_list')).toEqual([{ project: '/work/shop' }]);
    expect(qa('[data-requests-item]').map((e) => e.dataset.requestsItem)).toEqual(['ping', 'orders/create-order', 'orders/list']);
    expect(qa('[data-requests-folder]').map((e) => e.dataset.requestsFolder)).toEqual(['', 'orders']);
  });

  it('filters the list', async () => {
    await mount(() => <RequestsPanel />);
    await type('[data-requests-filter]', 'post');
    expect(qa('[data-requests-item]').map((e) => e.dataset.requestsItem)).toEqual(['orders/create-order']);
  });

  it('opens a request into the editor and marks {{variables}}', async () => {
    await mount(() => <RequestsPanel />);
    await open('orders/create-order');
    expect(q<HTMLInputElement>('[data-requests-url]')!.value).toBe('{{baseUrl}}/api/orders');
    expect(q<HTMLSelectElement>('[data-requests-method]')!.value).toBe('POST');
    expect(qa('[data-requests-url-preview] [data-requests-var]').map((e) => e.dataset.requestsVar)).toEqual(['baseUrl']);
  });

  it('warns about a secret that is not set yet', async () => {
    await mount(() => <RequestsPanel />);
    await open('orders/create-order');
    expect(q('[data-requests-unresolved]')?.textContent).toContain('apiToken');
    expect(q('[data-requests-unset-secrets]')?.textContent).toContain('apiToken');
  });

  it('flags invalid JSON with line and column', async () => {
    await mount(() => <RequestsPanel />);
    await open('orders/create-order');
    await click('[data-requests-tab="body"]');
    expect(q('[data-requests-json-ok]')).not.toBeNull();
    await type('[data-requests-body]', '{\n  "a": 1,\n  "b": ,\n}');
    const err = q('[data-requests-json-error]');
    expect(err).not.toBeNull();
    expect(err!.textContent).toContain('line 3');
    expect(err!.textContent).toMatch(/column \d+/);
  });

  it('accepts a {{variable}} as a bare JSON value', async () => {
    await mount(() => <RequestsPanel />);
    await open('orders/create-order');
    await click('[data-requests-tab="body"]');
    await type('[data-requests-body]', '{"qty":{{qty}}}');
    expect(q('[data-requests-json-error]')).toBeNull();
  });
});

describe('RequestsPanel send', () => {
  it('shows status, ms and assertions from the outcome', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    expect(calls('requests_run')[0]).toMatchObject({ args: { project: '/work/shop', id: 'ping', env: 'local' } });
    expect(q('[data-requests-status]')?.textContent).toBe('200 OK');
    expect(q('[data-requests-band]')?.dataset.requestsBand).toBe('2xx');
    expect(q('[data-requests-ms]')?.textContent).toBe('50 ms');
    expect(q('[data-requests-size]')?.textContent).toBe('312 B');
    expect(q('[data-requests-target]')?.textContent).toBe('local');
    expect(q('[data-requests-verdict]')?.dataset.requestsVerdict).toBe('pass');
    const checks = qa('[data-requests-assertion]');
    expect(checks.map((c) => c.dataset.requestsAssertion)).toEqual(['pass', 'fail']);
    expect(checks[1].textContent).toContain('50 ms > 30 ms');
    // The body is the first tab; timing is one click away.
    expect(q('[data-requests-body-json]')).not.toBeNull();
    expect(q('[data-requests-phase]')).toBeNull();
    await click('[data-requests-view="timing"]');
    expect(qa('[data-requests-phase]').map((p) => p.dataset.requestsPhase)).toEqual(['dns', 'ttfb', 'download']);
  });

  it('shows the status with its reason and why the expectation failed', async () => {
    runImpl = async () => runResult(
      {
        response: { status: 401, headers: [], body: '{"error":"no"}', binary: false, truncated: false, size: 137, redirected: false, location: null, remote_ip: null },
        expects: [{ check: 'status 2xx', pass: false, detail: 'got 401' }],
      },
      { passed: false, headline: 'GET [local] 401 · 48 ms' },
    );
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    expect(q('[data-requests-status]')?.textContent).toBe('401 Unauthorized');
    expect(q('[data-requests-band]')?.dataset.requestsBand).toBe('4xx');
    expect(q('[data-requests-verdict]')?.textContent).toContain('FAIL');
    expect(q('[data-requests-fail-reason]')?.textContent).toContain('expected 2xx, got 401');
    // The same facts are not repeated in a second line.
    expect(q('[data-requests-headline]')).toBeNull();
  });

  it('says nothing about a verdict when the request has no expectation', async () => {
    runImpl = async () => runResult({ expects: [] });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    expect(q('[data-requests-verdict]')).toBeNull();
    expect(q('[data-requests-assertions]')).toBeNull();
  });

  it('shows no statistics or histogram for a single run', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    await click('[data-requests-view="timing"]');
    expect(q('[data-requests-phase]')).not.toBeNull();
    expect(q('[data-requests-stats]')).toBeNull();
    expect(q('[data-requests-histogram]')).toBeNull();
    expect(q('[data-requests-cold]')).toBeNull();
  });

  it('sends the draft, not the id, once it was edited', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    await type('[data-requests-url]', '{{baseUrl}}/other');
    await click('[data-requests-send]');
    const args = calls('requests_run')[0].args as Record<string, unknown>;
    expect(args.id).toBeUndefined();
    expect(args.request).toMatchObject({ url: '{{baseUrl}}/other', method: 'GET' });
  });

  it('sends with Cmd+Enter', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    q('[data-requests-url]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
    await settle();
    expect(calls('requests_run')).toHaveLength(1);
  });

  it('shows min, median, p95 and the first cold sample for a repeat', async () => {
    const ms = [90, 40, 42, 41, 60];
    runImpl = async () => runResult({
      samples: ms.map((m) => ({ ms: m, status: 200, ok: true, error: null, timings })),
      stats: { stats: { n: 5, min: 40, median: 42, p95: 90, max: 90 }, failed: 0, cold_extra_ms: 49 },
    });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await change('[data-requests-repeat]', '5');
    await click('[data-requests-send]');
    expect((calls('requests_run')[0].args as { repeat: number }).repeat).toBe(5);
    expect(q('[data-requests-stats]')).toBeNull();
    await click('[data-requests-view="timing"]');
    expect(q('[data-requests-stat="min"]')?.textContent).toContain('40 ms');
    expect(q('[data-requests-stat="median"]')?.textContent).toContain('42 ms');
    expect(q('[data-requests-stat="p95"]')?.textContent).toContain('90 ms');
    expect(q('[data-requests-cold]')?.textContent).toContain('90 ms');
    expect(qa('[data-requests-bucket]').length).toBeGreaterThan(0);
  });

  it('clamps repeat to 50', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    await change('[data-requests-repeat]', '500');
    expect(store.requestsRepeat()).toBe(50);
  });

  it('shows the rejection of a declined confirmation', async () => {
    runImpl = async () => { throw 'Confirmation declined'; };
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    expect(q('[data-requests-run-error]')?.textContent).toContain('Confirmation declined');
  });

  it('shows "waiting for your confirmation" for a write on a protected env', async () => {
    let release!: (r: RequestRunResult) => void;
    runImpl = () => new Promise((res) => { release = res; });
    await mount(() => <RequestsPanel />);
    await open('orders/create-order');
    await change('[data-requests-env]', 'prod');
    expect(q('[data-requests-protected]')).not.toBeNull();
    await click('[data-requests-send]');
    expect(q('[data-requests-waiting-confirm]')?.textContent).toContain('Waiting for your confirmation');
    expect(q('[data-requests-timer]')).not.toBeNull();
    release(runResult());
    await settle();
    expect(q('[data-requests-inflight]')).toBeNull();
  });

  it('renders an untrusted body as text, never markup', async () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    runImpl = async () => runResult({
      response: { status: 200, headers: [['x-evil', evil]], body: evil, binary: false, truncated: false, size: 40, redirected: false, location: null, remote_ip: null },
    });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    expect(q('[data-requests-body-text]')?.textContent).toBe(evil);
    expect(host.querySelector('[data-requests-response] img')).toBeNull();
    await click('[data-requests-view="headers"]');
    expect(host.querySelector('[data-requests-response] img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('renders a JSON string value that looks like markup as text', async () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    runImpl = async () => runResult({
      response: { status: 200, headers: [], body: JSON.stringify({ name: evil }), binary: false, truncated: false, size: 40, redirected: false, location: null, remote_ip: null },
    });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    expect(q('[data-requests-body-json]')).not.toBeNull();
    expect(host.querySelector('[data-requests-response] img')).toBeNull();
    expect(q('[data-requests-body-json]')!.textContent).toContain('onerror');
  });
});

describe('RequestsPanel import', () => {
  it('fills the editor and lists the variables to define and the missing fields', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'requests_projects') return [project];
      if (cmd === 'requests_list') return briefs;
      if (cmd === 'requests_import') {
        return {
          request: { version: 1, name: 'Imported', method: 'POST', url: '{{baseUrl}}/api/x', headers: { authorization: 'Bearer {{authToken}}' }, body: { type: 'json', json: { a: 1 } } },
          variables: [{ name: 'authToken', hint: 'from the Authorization header' }],
          missing: ['name'], notes: [],
        };
      }
      return null;
    });
    await mount(() => <RequestsPanel />);
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-paste-text]', "curl -X POST http://127.0.0.1:4555/api/x -H 'Authorization: Bearer abc'");
    await click('[data-requests-import]');
    expect(calls('requests_import')[0]).toMatchObject({ baseUrl: 'http://127.0.0.1:4555' });
    expect(q<HTMLInputElement>('[data-requests-url]')!.value).toBe('{{baseUrl}}/api/x');
    expect(q<HTMLSelectElement>('[data-requests-method]')!.value).toBe('POST');
    expect(q('[data-requests-imported-vars]')?.textContent).toContain('authToken');
    expect(q('[data-requests-imported-missing]')?.textContent).toContain('name');
    expect(q('[data-requests-dirty]')).not.toBeNull();
  });

  it('hides the imported note after the first Send, and when it is dismissed', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'requests_projects') return [project];
      if (cmd === 'requests_list') return briefs;
      if (cmd === 'requests_import') {
        return { request: { version: 1, name: 'Imported', method: 'GET', url: '{{baseUrl}}/ping' }, variables: [], missing: [], notes: [] };
      }
      if (cmd === 'requests_run') return runImpl();
      return null;
    });
    await mount(() => <RequestsPanel />);
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-paste-text]', 'curl http://127.0.0.1:4555/ping');
    await click('[data-requests-import]');
    expect(q('[data-requests-imported]')).not.toBeNull();
    await click('[data-requests-imported-dismiss]');
    expect(q('[data-requests-imported]')).toBeNull();
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-paste-text]', 'curl http://127.0.0.1:4555/ping');
    await click('[data-requests-import]');
    expect(q('[data-requests-imported]')).not.toBeNull();
    await click('[data-requests-send]');
    expect(q('[data-requests-imported]')).toBeNull();
  });

  it('shows an import error', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'requests_projects') return [project];
      if (cmd === 'requests_list') return briefs;
      if (cmd === 'requests_import') throw 'Not a curl, JSON or HAR';
      return null;
    });
    await mount(() => <RequestsPanel />);
    await click('[data-requests-paste-toggle]');
    await type('[data-requests-paste-text]', 'hello');
    await click('[data-requests-import]');
    expect(q('[data-requests-import-error]')?.textContent).toContain('Not a curl');
  });
});

describe('RequestsPanel evidence', () => {
  const exported = {
    runId: 'rq-1', dir: '/work/shop/.astral/exports/requests/rq-1', markdownPath: '/work/shop/.astral/exports/requests/rq-1/evidence.md',
    jsonPath: '/work/shop/.astral/exports/requests/rq-1/evidence.json', panelPath: '/work/shop/.astral/exports/requests/rq-1/panel.png',
    files: [], bytes: 10, markdown: '# Evidence\nPASS', summary: 'GET /ping 200 PASS',
  };
  const withExport = () => {
    mockIpc();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => (cmd === 'requests_export_evidence' ? exported : base(cmd, args)));
  };

  it('exports without a rectangle when the screenshot box is off, and shows the paths', async () => {
    withExport();
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    await click('[data-requests-export-menu]');
    await clickDoc('[data-requests-export]');
    expect(calls('requests_export_evidence')[0]).toEqual({ runId: 'rq-1', project: '/work/shop', includeScreenshot: false, panelRect: undefined });
    expect(qa('[data-requests-evidence-file]').map((e) => e.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('evidence.md'), expect.stringContaining('panel.png')]),
    );
  });

  it('passes the panel rectangle when the screenshot box is on, and copies the markdown', async () => {
    withExport();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await mount(() => <RequestsPanel />);
    vi.spyOn(q('[data-requests-panel]')!, 'getBoundingClientRect').mockReturnValue({ x: 10, y: 20, width: 700, height: 500, top: 20, left: 10, right: 710, bottom: 520, toJSON: () => ({}) });
    await open('ping');
    await click('[data-requests-send]');
    await click('[data-requests-export-menu]');
    await clickDoc('[data-requests-screenshot]');
    await clickDoc('[data-requests-export]');
    expect(qd('[data-requests-export-popover]')).toBeNull();
    expect(calls('requests_export_evidence')[0]).toEqual({
      runId: 'rq-1', project: '/work/shop', includeScreenshot: true, panelRect: { x: 10, y: 20, width: 700, height: 500 },
    });
    await click('[data-requests-copy-markdown]');
    expect(writeText).toHaveBeenCalledWith('# Evidence\nPASS');
  });

  it('shows why an export failed', async () => {
    mockIpc();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_export_evidence') throw 'Could not capture the window';
      return base(cmd, args);
    });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-send]');
    await click('[data-requests-export-menu]');
    await clickDoc('[data-requests-export]');
    expect(q('[data-requests-evidence-error]')?.textContent).toContain('Could not capture');
  });
});

describe('RequestsPanel variables', () => {
  const SECRET = 'S3cretValueForTest';

  it('sends a secret once and clears the input', async () => {
    await mount(() => <RequestsPanel />);
    expect(q('[data-requests-var-state]')?.dataset.requestsVarState).toBe('unset');
    await click('[data-requests-var-edit]');
    const input = q<HTMLInputElement>('[data-requests-secret-input]')!;
    expect(input.type).toBe('password');
    await type('[data-requests-secret-input]', SECRET);
    await click('[data-requests-secret-store]');
    expect(calls('requests_var_set_secret')).toEqual([{ project: '/work/shop', env: undefined, name: 'apiToken', value: SECRET }]);
    expect(input.value).toBe('');
    expect(q('[data-requests-secret-input]')).toBeNull();
    expect(host.innerHTML).not.toContain(SECRET);
  });

  it('clears the input even when storing fails', async () => {
    mockIpc();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_var_set_secret') throw 'Keychain locked';
      return base(cmd, args);
    });
    await mount(() => <RequestsPanel />);
    await click('[data-requests-var-edit]');
    await type('[data-requests-secret-input]', SECRET);
    await click('[data-requests-secret-store]');
    expect(q<HTMLInputElement>('[data-requests-secret-input]')!.value).toBe('');
    expect(q('[data-requests-var-error]')?.textContent).toContain('Keychain locked');
    expect(host.innerHTML).not.toContain(SECRET);
  });
});

describe('RequestsPanel delete', () => {
  it('asks first and deletes only after the confirmation', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    await click('[data-requests-delete]');
    expect(calls('requests_delete')).toHaveLength(0);
    expect(q('[data-requests-delete-confirm]')?.textContent).toContain('ping');
    await click('[data-requests-delete-no]');
    expect(calls('requests_delete')).toHaveLength(0);
    await click('[data-requests-delete]');
    await click('[data-requests-delete-yes]');
    expect(calls('requests_delete')).toEqual([{ project: '/work/shop', id: 'ping' }]);
  });
});

describe('RequestsPanel save and demo', () => {
  it('saves an edited request over its file', async () => {
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_save') return { id: args.id, path: '.astral/requests/ping.json', summary: '' };
      if (cmd === 'requests_projects') return [project];
      if (cmd === 'requests_list') return briefs;
      if (cmd === 'requests_get') return saved[args.id as string];
      return [];
    });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await type('[data-requests-url]', '{{baseUrl}}/pong');
    await click('[data-requests-save]');
    expect(calls('requests_save')[0]).toMatchObject({ project: '/work/shop', id: 'ping', replace: true, request: { url: '{{baseUrl}}/pong' } });
    expect(q('[data-requests-dirty]')).toBeNull();
  });

  it('shows the refusal of a literal secret', async () => {
    invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'requests_save') throw 'Header authorization looks like a credential: use {{variable}}';
      if (cmd === 'requests_projects') return [project];
      if (cmd === 'requests_list') return briefs;
      if (cmd === 'requests_get') return saved[args.id as string];
      return [];
    });
    await mount(() => <RequestsPanel />);
    await open('ping');
    await type('[data-requests-url]', '{{baseUrl}}/pong');
    await click('[data-requests-save]');
    expect(q('[data-requests-save-error]')?.textContent).toContain('looks like a credential');
  });

  it('Demo mode hides the left column and the secondary tabs', async () => {
    await mount(() => <RequestsPanel />);
    await open('ping');
    expect(q('[data-requests-left]')).not.toBeNull();
    expect(q('[data-requests-tab="headers"]')).not.toBeNull();
    await click('[data-requests-demo]');
    expect(q('[data-requests-panel]')?.dataset.demo).toBe('true');
    expect(q('[data-requests-left]')).toBeNull();
    expect(q('[data-requests-tab="headers"]')).toBeNull();
    expect(q('[data-requests-send]')).not.toBeNull();
  });
});

describe('RequestsPanel errors', () => {
  it('shows "Developer mode is off" from a rejecting command', async () => {
    invoke.mockImplementation(async () => { throw 'Developer mode is off'; });
    await mount(() => <RequestsPanel />);
    expect(q('[data-requests-error]')?.textContent).toContain('Developer mode is off');
  });
});

describe('Recent on this site', () => {
  const recent: RequestRecent = {
    origin: 'http://127.0.0.1:4555', key: 'POST /api/orders/{id}', seen: 3, status: 201, ms: 12, ts: 1,
    variables: ['authToken'],
    request: {
      version: 1, name: 'POST /api/orders/42', method: 'POST', url: 'http://127.0.0.1:4555/api/orders/42',
      headers: { authorization: 'Bearer {{authToken}}' }, body: { type: 'json', json: { sku: 'a' } },
    },
  };

  it('shows an empty hint, then the remembered calls', async () => {
    await mount(() => <RequestsPanel />);
    expect(q('[data-requests-recent-empty]')).not.toBeNull();
    dispose?.();
    host.remove();
    recents = [recent];
    await mount(() => <RequestsPanel />);
    expect(qa('[data-requests-recent-row]')).toHaveLength(1);
    expect(q('[data-requests-recent]')?.textContent).toContain('POST /api/orders/{id}');
    expect(q('[data-requests-recent]')?.textContent).toContain('3 seen');
  });

  it('offers Save and Send again as icon buttons with tooltips, on the row itself', async () => {
    recents = [recent];
    await mount(() => <RequestsPanel />);
    const row = q('[data-requests-recent-row]')!;
    const save = row.querySelector<HTMLButtonElement>('[data-requests-recent-save]')!;
    const resend = row.querySelector<HTMLButtonElement>('[data-requests-recent-resend]')!;
    expect([save.getAttribute('aria-label'), save.title]).toEqual(['Save as a request', 'Save as a request']);
    expect([resend.getAttribute('aria-label'), resend.title]).toEqual(['Send again', 'Send again']);
    expect(save.textContent).toBe('');
    expect(save.parentElement).toBe(row);
    expect(resend.parentElement).toBe(row);
  });

  it('Resend sends the call with the env origin as {{baseUrl}}', async () => {
    recents = [recent];
    await mount(() => <RequestsPanel />);
    await click('[data-requests-recent-resend]');
    const run = calls('requests_run')[0].args as { request: SavedRequest; env: string };
    expect(run.env).toBe('local');
    expect(run.request.url).toBe('{{baseUrl}}/api/orders/42');
    expect(run.request.headers?.authorization).toBe('Bearer {{authToken}}');
    // The note has done its job once the call was sent.
    expect(q('[data-requests-imported]')).toBeNull();
  });

  it('Save files the call as a new request', async () => {
    recents = [recent];
    await mount(() => <RequestsPanel />);
    await click('[data-requests-recent-save]');
    const save = calls('requests_save')[0];
    expect((save.request as SavedRequest).method).toBe('POST');
    expect(save.replace).toBe(false);
  });
});
