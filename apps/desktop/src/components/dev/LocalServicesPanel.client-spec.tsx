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
import type { DevMcpStatus, LocalServicesSnapshot } from '../../lib/commands';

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

  it('shows the owning process next to a page-chosen title', async () => {
    mockIpc(snapshot());
    await mount(() => <LocalServicesPanel />);
    expect(q('[data-services-row="p:4561"] [data-services-name]')?.textContent?.trim()).toBe('node');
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
