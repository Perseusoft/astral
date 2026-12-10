// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The Local services panel (#172), rendered for real against a mocked IPC.
 *
 * Pins: rows from a snapshot with health, process and agent; Open spawns a
 * browser panel on http://localhost:4561/; the saved-login chip comes from the
 * passwords list (origin and username); the Docker footer; a page title is
 * text, never markup; the sidebar row exists only with Developer mode on.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { LocalServicesPanel } = await import('./LocalServicesPanel');
const { default: WorkspaceSidebar } = await import('../panels/WorkspaceSidebar');
const store = await import('../../store/local-services');
const dev = await import('../../store/devmcp');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
import type { DevMcpStatus, LocalService, LocalServicesSnapshot } from '../../lib/commands';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector(sel) as T | null;
const qa = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];

const setDev = (enabled: boolean) =>
  dev.applyDevMcpStatus({
    settings: { enabled, scope: 'shared', groups: {} },
    listening: enabled, platformSupported: true, connectCommand: 'astral-mcp', clients: [], sharedTabs: [],
  } as unknown as DevMcpStatus);

const snapshot = (over: Partial<LocalServicesSnapshot> = {}): LocalServicesSnapshot => ({
  ts: 1,
  services: [
    {
      key: 'p:4561', port: 4561, addrs: ['127.0.0.1', '::1'], url: null,
      process: { pid: 10, name: 'node', cwd: '/Users/me/dev/devlab', startedTs: null },
      container: null,
      probe: { scheme: 'http', status: 200, title: 'DevLab', ms: 4, redirect: null, error: null },
      agent: 'claude-code', relevant: true,
    },
    {
      key: 'p:4562', port: 4562, addrs: ['127.0.0.1'], url: null,
      process: { pid: 11, name: 'node', cwd: null, startedTs: null },
      container: null,
      probe: { scheme: 'http', status: 200, title: '<img src=x onerror="window.__pwned=1">', ms: 4, redirect: null, error: null },
      agent: null, relevant: true,
    },
  ],
  docker: { state: 'absent', socket: null, error: null },
  notes: [], truncated: false,
  ...over,
});

const mockIpc = (snap: LocalServicesSnapshot, logins: unknown[] = []) =>
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === 'local_services_scan') return snap;
    if (cmd === 'passwords_list') return logins;
    if (cmd === 'local_services_probe') return snap.services[0].probe;
    return null;
  });

const mount = async (ui: () => import('solid-js').JSX.Element) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(ui, host);
  await settle();
};

beforeEach(() => {
  localStorage.clear();
  setLanguage('en');
  setDev(true);
  store.resetLocalServicesForTests();
  dataStore.clear();
  invoke.mockReset();
  delete (window as unknown as { __pwned?: number }).__pwned;
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  vi.restoreAllMocks();
});

describe('LocalServicesPanel', () => {
  it('lists rows from the snapshot with health, process and agent', async () => {
    mockIpc(snapshot());
    await mount(() => <LocalServicesPanel />);
    const rows = qa('[data-services-row]');
    expect(rows.map((r) => r.dataset.servicesRow)).toEqual(['p:4561', 'p:4562']);
    expect(rows[0].textContent).toContain(':4561');
    expect(rows[0].textContent).toContain('DevLab');
    expect(rows[0].textContent).toContain('node · devlab');
    expect(rows[0].querySelector('[data-services-dot]')?.getAttribute('data-services-dot')).toBe('ok');
    expect(rows[0].querySelector('[data-services-agent]')?.textContent).toContain('claude-code');
    expect(invoke).toHaveBeenCalledWith('local_services_scan', { options: { probe: true, includeAll: false } });
  });

  it('Open spawns a browser panel on http://localhost:4561/', async () => {
    mockIpc(snapshot());
    const spawn = vi.spyOn(dataStore, 'spawnBrowserPanel').mockReturnValue('b1');
    await mount(() => <LocalServicesPanel />);
    q<HTMLButtonElement>('[data-services-row="p:4561"] [data-services-open]')!.click();
    expect(spawn).toHaveBeenCalledWith('http://localhost:4561/');
  });

  it('Open uses 127.0.0.1 when the service is bound to IPv4 loopback only', async () => {
    mockIpc(snapshot());
    const spawn = vi.spyOn(dataStore, 'spawnBrowserPanel').mockReturnValue('b1');
    await mount(() => <LocalServicesPanel />);
    q<HTMLButtonElement>('[data-services-row="p:4562"] [data-services-open]')!.click();
    expect(spawn).toHaveBeenCalledWith('http://127.0.0.1:4562/');
  });

  it('shows the owning process and folder beside a page-chosen title', async () => {
    mockIpc(snapshot());
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-row="p:4561"] [data-services-meta]')?.textContent?.trim()).toBe('node · devlab');
    expect(q('[data-services-row="p:4561"] [data-services-title]')?.textContent?.trim()).toBe('DevLab');
  });

  it('shows the saved-login chip from the passwords list', async () => {
    const entry = (origin: string, username: string) => ({ id: origin, origin, username, createdAt: 0, updatedAt: 0, lastUsedAt: null });
    mockIpc(snapshot(), [entry('http://localhost:4561', 'ana'), entry('http://localhost:3000', 'bob')]);
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-row="p:4561"] [data-services-login]')?.textContent).toBe('Login: ana');
    expect(q('[data-services-row="p:4562"] [data-services-login]')?.textContent).toBe('2 saved on other local ports');
  });

  it('says Docker is not detected in the footer', async () => {
    mockIpc(snapshot());
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-docker]')?.textContent).toBe('Docker not detected');
  });

  it('renders an untrusted page title as text, not markup', async () => {
    mockIpc(snapshot());
    await mount(() => <LocalServicesPanel />);
    const row = q('[data-services-row="p:4562"]')!;
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('[data-services-title]')?.textContent).toBe('<img src=x onerror="window.__pwned=1">');
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('shows the empty state', async () => {
    mockIpc(snapshot({ services: [] }));
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-empty]')).not.toBeNull();
  });
});

describe('Local services sidebar row', () => {
  it('is absent when Developer mode is off and present when on', async () => {
    invoke.mockResolvedValue(null);
    setDev(false);
    await mount(() => <WorkspaceSidebar open={true} onClose={() => {}} />);
    expect(q('[data-workspace-services]')).toBeNull();
    dispose?.();
    host.remove();
    setDev(true);
    await mount(() => <WorkspaceSidebar open={true} onClose={() => {}} />);
    expect(q('[data-workspace-services]')).not.toBeNull();
  });
});

type Project = NonNullable<LocalService['project']>;
const svc = (port: number, project?: Project, over: Partial<LocalService> = {}): LocalService => ({
  key: `p:${port}`, port, addrs: ['127.0.0.1'], url: null,
  process: { pid: port, name: 'node', cwd: project?.root ?? null, startedTs: null },
  container: null,
  probe: { scheme: 'http', status: 200, title: null, ms: 1, redirect: null, error: null },
  agent: null, relevant: true, ...(project ? { project } : {}), ...over,
});
const zeta: Project = { root: '/w/zeta', name: 'zeta', kind: 'git' };
const alpha: Project = { root: '/w/alpha', name: 'alpha', kind: 'compose' };
const astral: Project = { root: '/w/astral', name: 'astral', kind: 'astral' };
const grouped = () =>
  snapshot({ services: [svc(3001, zeta), svc(3002, alpha), svc(3003), svc(3004, astral), svc(3005, zeta)] });
const click = (sel: string) => q<HTMLButtonElement>(sel)!.click();

describe('LocalServicesPanel grouping', () => {
  it('orders Astral projects, then the others by name, then Other', async () => {
    mockIpc(grouped());
    await mount(() => <LocalServicesPanel />);
    expect(qa('[data-services-group]').map((g) => g.dataset.servicesGroup)).toEqual(['/w/astral', '/w/alpha', '/w/zeta', '']);
    expect(qa('[data-services-group-name]').map((n) => n.textContent)).toEqual(['astral', 'alpha', 'zeta', 'Other']);
    expect(qa('[data-services-group-count]').map((n) => n.textContent)).toEqual(['1', '1', '2', '1']);
    expect(q('[data-services-group="/w/astral"] [data-services-group-kind]')?.textContent).toBe('Astral project');
    expect(q('[data-services-group="/w/alpha"] [data-services-group-toggle]')?.getAttribute('title')).toBe('/w/alpha');
  });

  it('filters across groups, matches the project name and hides groups with no match', async () => {
    mockIpc(grouped());
    await mount(() => <LocalServicesPanel />);
    const input = q<HTMLInputElement>('[data-services-filter]')!;
    input.value = 'zeta';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await settle();
    expect(qa('[data-services-group]').map((g) => g.dataset.servicesGroup)).toEqual(['/w/zeta']);
    expect(qa('[data-services-row]')).toHaveLength(2);
    input.value = ':3003';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await settle();
    expect(qa('[data-services-group]').map((g) => g.dataset.servicesGroup)).toEqual(['']);
  });

  it('remembers collapsed groups', async () => {
    mockIpc(grouped());
    await mount(() => <LocalServicesPanel />);
    click('[data-services-group="/w/zeta"] [data-services-group-toggle]');
    await settle();
    expect(qa('[data-services-group="/w/zeta"] [data-services-row]')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('astral.localServices.collapsed') ?? '[]')).toEqual(['/w/zeta']);
    dispose?.();
    host.remove();
    store.resetLocalServicesForTests();
    await mount(() => <LocalServicesPanel />);
    expect(qa('[data-services-group="/w/zeta"] [data-services-row]')).toHaveLength(0);
    expect(q('[data-services-group="/w/zeta"] [data-services-group-count]')?.textContent).toBe('2');
  });

  it('works when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    store.resetLocalServicesForTests();
    mockIpc(grouped());
    await mount(() => <LocalServicesPanel />);
    click('[data-services-group="/w/zeta"] [data-services-group-toggle]');
    await settle();
    expect(qa('[data-services-group="/w/zeta"] [data-services-row]')).toHaveLength(0);
  });
});

describe('LocalServicesPanel hide', () => {
  it('hides a row, counts it, shows it dimmed and unhides it, persisted', async () => {
    mockIpc(grouped());
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-show-hidden]')).toBeNull();
    click('[data-services-row="p:3001"] [data-services-hide]');
    await settle();
    expect(q('[data-services-row="p:3001"]')).toBeNull();
    expect(q('[data-services-group="/w/zeta"] [data-services-group-count]')?.textContent).toBe('1');
    expect(q('[data-services-show-hidden]')!.parentElement?.textContent).toContain('Show hidden (1)');
    expect(JSON.parse(localStorage.getItem('astral.localServices.hidden') ?? '[]')).toHaveLength(1);

    dispose?.();
    host.remove();
    store.resetLocalServicesForTests();
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-row="p:3001"]')).toBeNull();
    click('[data-services-show-hidden]');
    await settle();
    const row = q('[data-services-row="p:3001"]')!;
    expect(row.hasAttribute('data-hidden')).toBe(true);
    expect(row.querySelector('[data-services-hide]')?.textContent).toBe('Unhide');
    click('[data-services-row="p:3001"] [data-services-hide]');
    await settle();
    expect(JSON.parse(localStorage.getItem('astral.localServices.hidden') ?? '[]')).toEqual([]);
    expect(q('[data-services-row="p:3001"]')!.hasAttribute('data-hidden')).toBe(false);
  });

  it('hides a whole group by project root and counts its rows', async () => {
    mockIpc(grouped());
    await mount(() => <LocalServicesPanel />);
    click('[data-services-group="/w/zeta"] [data-services-group-hide]');
    await settle();
    expect(q('[data-services-group="/w/zeta"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem('astral.localServices.hidden') ?? '[]')).toEqual(['g:/w/zeta']);
    expect(q('[data-services-show-hidden]')!.parentElement?.textContent).toContain('Show hidden (2)');
    click('[data-services-show-hidden]');
    await settle();
    expect(q('[data-services-group="/w/zeta"]')!.hasAttribute('data-hidden')).toBe(true);
    expect(q('[data-services-group="/w/zeta"] [data-services-group-hide]')?.textContent).toBe('Unhide group');
    expect(invoke).not.toHaveBeenCalledWith('local_services_stop', expect.anything());
  });
});

describe('LocalServicesPanel stop', () => {
  const stopResult = (over: Record<string, unknown> = {}) => ({
    key: 'p:3001', pid: 3001, name: 'node', port: 3001, confirmed: true, signal: 'SIGTERM', stillRunning: false, ...over,
  });
  const mockStop = (impl: (args: { key: string; force?: boolean }) => unknown) =>
    invoke.mockImplementation(async (cmd: string, args: { key: string; force?: boolean }) => {
      if (cmd === 'local_services_scan') return grouped();
      if (cmd === 'passwords_list') return [];
      if (cmd === 'local_services_stop') return impl(args);
      return null;
    });
  const scans = () => invoke.mock.calls.filter((c) => c[0] === 'local_services_scan').length;

  it('rescans after a confirmed stop', async () => {
    mockStop(() => stopResult());
    await mount(() => <LocalServicesPanel />);
    const before = scans();
    click('[data-services-row="p:3001"] [data-services-stop]');
    await settle();
    expect(invoke).toHaveBeenCalledWith('local_services_stop', { key: 'p:3001' });
    expect(scans()).toBeGreaterThan(before);
    expect(q('[data-services-stop-state]')).toBeNull();
  });

  it('does nothing when the confirmation is declined', async () => {
    mockStop(() => stopResult({ confirmed: false, signal: null }));
    await mount(() => <LocalServicesPanel />);
    const before = scans();
    click('[data-services-row="p:3001"] [data-services-stop]');
    await settle();
    expect(scans()).toBe(before);
    expect(q('[data-services-stop-state]')).toBeNull();
  });

  it('offers Force stop when the process is still running', async () => {
    mockStop((a) => (a.force ? stopResult({ signal: 'SIGKILL' }) : stopResult({ stillRunning: true })));
    await mount(() => <LocalServicesPanel />);
    click('[data-services-row="p:3001"] [data-services-stop]');
    await settle();
    expect(q('[data-services-row="p:3001"] [data-services-stop-state="still"]')?.textContent).toContain('Still running');
    click('[data-services-row="p:3001"] [data-services-force-stop]');
    await settle();
    expect(invoke).toHaveBeenCalledWith('local_services_stop', { key: 'p:3001', force: true });
    expect(q('[data-services-stop-state]')).toBeNull();
  });

  it('shows a refusal inline on the row', async () => {
    mockStop(() => { throw 'not a process you started'; });
    await mount(() => <LocalServicesPanel />);
    click('[data-services-row="p:3001"] [data-services-stop]');
    await settle();
    expect(q('[data-services-row="p:3001"] [data-services-stop-state="error"]')?.textContent).toContain('not a process you started');
    expect(q('[data-services-row="p:3002"] [data-services-stop-state]')).toBeNull();
  });

  it('offers no Stop on a container', async () => {
    const container = svc(8080, undefined, {
      key: 'c:abcdef123456', process: null,
      container: { id12: 'abcdef123456', name: 'db', image: 'postgres', state: 'running', status: 'Up', createdTs: 0, composeProject: null, composeService: null, composeDir: null, ports: [] },
    });
    mockIpc(snapshot({ services: [container, svc(3001, zeta)] }));
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-row="c:abcdef123456"]')).not.toBeNull();
    expect(q('[data-services-row="c:abcdef123456"] [data-services-stop]')).toBeNull();
    expect(q('[data-services-row="p:3001"] [data-services-stop]')).not.toBeNull();
  });
});
