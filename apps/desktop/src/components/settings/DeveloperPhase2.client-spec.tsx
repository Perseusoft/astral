// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings → Developer, phase 2: "Connect your AI tool" and Browser profiles,
 * rendered inside the real pane with every `invoke` watched.
 *
 * Pins: turning the mode on and connecting a client is two clicks; a connect
 * shows exactly what Rust changed (file, backup, CLI) and the restart hint;
 * `bridgeWarning` is shown and disables connecting (not removing); an
 * unverified path is marked; a profile delete is refused in the UI while in
 * use, reports "pending restart", and shows Rust's `warning` instead of a
 * clean delete.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: DeveloperSettings } = await import('./DeveloperSettings');
const dev = await import('../../store/devmcp');
const { resetBrowserProfilesForTests } = await import('../../store/browser-profiles');
const { setLanguage } = await import('../../store/language');
import type {
  BrowserProfileDeleted,
  BrowserProfileInfo,
  DevMcpSettings,
  DevMcpStatus,
  McpClientChange,
  McpClientTarget,
} from '../../lib/commands';

const settings = (over: Partial<DevMcpSettings> = {}): DevMcpSettings => ({
  enabled: false,
  scope: 'shared',
  groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false },
  ...over,
});

const status = (over: Partial<DevMcpStatus> = {}): DevMcpStatus => ({
  settings: settings(),
  listening: false,
  platformSupported: true,
  connectCommand: 'claude mcp add --scope user astral -- "/Applications/Astral.app/Contents/MacOS/astral-mcp"',
  bridgePath: '/Applications/Astral.app/Contents/MacOS/astral-mcp',
  clients: [],
  sharedTabs: [],
  ...over,
});

const target = (over: Partial<McpClientTarget>): McpClientTarget => ({
  id: 'cursor',
  name: 'Cursor',
  detected: true,
  method: 'file',
  configPath: '/Users/me/.cursor/mcp.json',
  installed: false,
  upToDate: false,
  pathDocumented: true,
  skills: 'unsupported',
  skillsConflicts: [],
  ...over,
});

let current: DevMcpStatus;
let installNote: string | undefined;
let targets: McpClientTarget[];
let profiles: BrowserProfileInfo[];
let deleteResult: BrowserProfileDeleted | Error;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

async function mount(s: DevMcpStatus): Promise<void> {
  current = s;
  dev.applyDevMcpStatus(s);
  dispose = render(() => <DeveloperSettings />, host);
  await settle();
}

beforeEach(() => {
  installNote = undefined;
  setLanguage('en');
  targets = [
    target({ id: 'claudeCode', name: 'Claude Code', method: 'cli', configPath: '/Users/me/.claude.json', cliPath: '/usr/local/bin/claude' }),
    target({ id: 'cursor', name: 'Cursor' }),
    target({ id: 'windsurf', name: 'Windsurf', detected: false, pathDocumented: false, configPath: '/Users/me/.codeium/windsurf/mcp_config.json' }),
  ];
  profiles = [];
  deleteResult = { id: 'x', removedStore: true, removalPendingRestart: false, wiped: true };
  invoke.mockReset();
  invoke.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case 'devmcp_status':
        return Promise.resolve(current);
      case 'devmcp_set_settings':
        current = { ...current, settings: args!.settings as DevMcpSettings, listening: true };
        return Promise.resolve(current);
      case 'devmcp_client_targets':
        return Promise.resolve(targets);
      case 'devmcp_client_install': {
        const change: McpClientChange = {
          target: 'cursor',
          action: 'added',
          method: 'file',
          configPath: '/Users/me/.cursor/mcp.json',
          backupPath: '/Users/me/.cursor/mcp.json.astral-backup',
          after: { type: 'stdio', command: '/Applications/Astral.app/Contents/MacOS/astral-mcp' },
        };
        targets = targets.map((t) => (t.id === args!.target ? { ...t, installed: true, upToDate: true } : t));
        return Promise.resolve(change);
      }
      case 'devmcp_client_install_skills':
        targets = targets.map((t) => (t.id === args!.target ? { ...t, skills: 'installed', skillsPath: '/Users/me/.claude' } : t));
        return Promise.resolve({ target: args!.target, action: 'added', method: 'file', note: installNote });
      case 'devmcp_client_uninstall':
        return Promise.resolve({ target: args!.target, action: 'removed', method: 'cli', cliCommand: ['claude', 'mcp', 'remove', '--scope', 'user', 'astral'] });
      case 'browser_profiles_list':
        return Promise.resolve(profiles);
      case 'browser_profile_delete':
        return deleteResult instanceof Error ? Promise.reject(deleteResult.message) : Promise.resolve(deleteResult);
      default:
        return Promise.resolve(null);
    }
  });
  dev.resetDevMcpForTests();
  resetBrowserProfilesForTests(null);
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('connect your AI tool', () => {
  it('lists the targets with their state, and marks an unverified path', async () => {
    await mount(status());
    expect(calls('devmcp_client_targets')).toHaveLength(1);
    expect(q('[data-devmcp-client-target="cursor"]')!.getAttribute('data-state')).toBe('detected');
    expect(q('[data-devmcp-client-target="windsurf"]')!.getAttribute('data-state')).toBe('not_detected');
    expect(q('[data-devmcp-client-target="windsurf"] [data-devmcp-unverified]')).not.toBeNull();
    expect(q('[data-devmcp-client-target="cursor"] [data-devmcp-unverified]')).toBeNull();
  });

  it('two clicks: switch on, then Connect — and it shows exactly what changed', async () => {
    await mount(status());
    q('[data-devmcp-switch="enabled"]')!.click();
    await settle();
    expect(calls('devmcp_set_settings')).toHaveLength(1);
    q<HTMLButtonElement>('[data-devmcp-client-action="cursor"]')!.click();
    await settle();
    expect(calls('devmcp_client_install')).toEqual([['devmcp_client_install', { target: 'cursor' }]]);
    const change = q('[data-devmcp-client-change="added"]')!;
    expect(change.textContent).toContain('Astral was added to Cursor.');
    expect(q('[data-devmcp-change-file]')!.textContent).toContain('/Users/me/.cursor/mcp.json');
    expect(q('[data-devmcp-change-backup]')!.textContent).toContain('/Users/me/.cursor/mcp.json.astral-backup');
    expect(q('[data-devmcp-restart-hint]')!.textContent).toBe('Restart Cursor to load it.');
    // Re-listed after the change: the row now reads connected and offers Disconnect.
    expect(calls('devmcp_client_targets').length).toBeGreaterThanOrEqual(2);
    expect(q('[data-devmcp-client-target="cursor"]')!.getAttribute('data-state')).toBe('connected');
    expect(q('[data-devmcp-client-action="cursor"]')!.textContent).toBe('Disconnect');
  });

  it('disconnect via the CLI shows the command it ran', async () => {
    targets = targets.map((t) => (t.id === 'claudeCode' ? { ...t, installed: true, upToDate: true } : t));
    await mount(status({ settings: settings({ enabled: true }) }));
    q<HTMLButtonElement>('[data-devmcp-client-action="claudeCode"]')!.click();
    await settle();
    expect(calls('devmcp_client_uninstall')).toEqual([['devmcp_client_uninstall', { target: 'claudeCode' }]]);
    expect(q('[data-devmcp-change-cli]')!.textContent).toContain('claude mcp remove --scope user astral');
  });

  it('bridgeWarning is shown and disables connecting, but not removing', async () => {
    targets = targets.map((t) => (t.id === 'claudeCode' ? { ...t, installed: true, upToDate: true } : t));
    await mount(status({ bridgeWarning: 'Astral is running from a temporary (translocated) location.' }));
    expect(q('[data-devmcp-bridge-warning]')!.textContent).toContain('translocated');
    expect(q<HTMLButtonElement>('[data-devmcp-client-action="cursor"]')!.disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-devmcp-client-action="claudeCode"]')!.disabled).toBe(false);
    q<HTMLButtonElement>('[data-devmcp-client-action="cursor"]')!.click();
    await settle();
    expect(calls('devmcp_client_install')).toHaveLength(0);
  });

  it('a refused install says so', async () => {
    await mount(status({ settings: settings({ enabled: true }) }));
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'devmcp_client_install') return Promise.reject('config is not valid JSON');
      if (cmd === 'devmcp_client_targets') return Promise.resolve(targets);
      return Promise.resolve(null);
    });
    q<HTMLButtonElement>('[data-devmcp-client-action="cursor"]')!.click();
    await settle();
    expect(q('[data-devmcp-client-failure]')!.textContent).toContain('config is not valid JSON');
    expect(q('[data-devmcp-client-change]')).toBeNull();
  });
});

describe('Astral skill and subagent for Claude Code', () => {
  const withSkills = (skills: McpClientTarget['skills'], skillsPath?: string, skillsConflicts: string[] = []) => {
    targets = targets.map((t) => (t.id === 'claudeCode' ? { ...t, skills, skillsPath, skillsConflicts } : t));
  };

  it('missing: suggests it, installs on click and shows the installed state', async () => {
    withSkills('missing');
    await mount(status());
    const action = q<HTMLButtonElement>('[data-devmcp-skills-action="claudeCode"]')!;
    expect(action.textContent).toBe('Install');
    expect(q('[data-devmcp-skills-hint]')!.textContent).toContain('astral-tester subagent');
    action.click();
    await settle();
    expect(calls('devmcp_client_install_skills')).toEqual([['devmcp_client_install_skills', { target: 'claudeCode' }]]);
    expect(q('[data-devmcp-skills-action="claudeCode"]')).toBeNull();
    expect(q('[data-devmcp-skills-installed]')!.textContent).toContain('/Users/me/.claude');
    expect(q('[data-devmcp-skills-result="added"]')).not.toBeNull();
  });

  it('outdated: the button says Update', async () => {
    withSkills('outdated', '/Users/me/.claude');
    await mount(status());
    expect(q('[data-devmcp-skills-action="claudeCode"]')!.textContent).toBe('Update');
  });

  it('conflict: lists the real files and offers no button', async () => {
    withSkills('conflict', '/Users/me/.claude', ['/Users/me/.claude/skills/astral-testing/SKILL.md']);
    await mount(status());
    const box = q('[data-devmcp-skills-conflict]')!;
    expect(box.textContent).toContain('/Users/me/.claude/skills/astral-testing/SKILL.md');
    expect(box.textContent).toContain('These files are yours');
    expect(q('[data-devmcp-skills-action="claudeCode"]')).toBeNull();
  });

  it('agent-only conflict: still offers Install and lists the agent file', async () => {
    withSkills('missing', '/Users/me/.claude', ['/Users/me/.claude/agents/astral-tester.md']);
    await mount(status());
    expect(q<HTMLButtonElement>('[data-devmcp-skills-action="claudeCode"]')!.textContent).toBe('Install');
    expect(q('[data-devmcp-skills-conflict]')!.textContent).toContain('/Users/me/.claude/agents/astral-tester.md');
  });

  it('shows the note returned by the install', async () => {
    installNote = 'Left your astral-tester.md alone.';
    withSkills('missing', '/Users/me/.claude', ['/Users/me/.claude/agents/astral-tester.md']);
    await mount(status());
    q<HTMLButtonElement>('[data-devmcp-skills-action="claudeCode"]')!.click();
    await settle();
    expect(q('[data-devmcp-skills-note]')!.textContent).toContain('Left your astral-tester.md alone.');
  });

  it('unsupported: shows nothing', async () => {
    await mount(status());
    expect(q('[data-devmcp-skills]')).toBeNull();
  });

  it('a refused install shows the error inline', async () => {
    withSkills('missing');
    await mount(status());
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'devmcp_client_install_skills') return Promise.reject('permission denied');
      if (cmd === 'devmcp_client_targets') return Promise.resolve(targets);
      return Promise.resolve(null);
    });
    q<HTMLButtonElement>('[data-devmcp-skills-action="claudeCode"]')!.click();
    await settle();
    expect(q('[data-devmcp-skills-failure]')!.textContent).toContain('permission denied');
  });
});

describe('browser profiles', () => {
  const profile = (over: Partial<BrowserProfileInfo>): BrowserProfileInfo => ({
    id: 'shop',
    label: 'Shop',
    createdAt: 1_700_000_000_000,
    uuid: 'u',
    inUse: false,
    openTabs: [],
    sizeBytes: 3 * 1024 * 1024,
    ...over,
  });

  it('lists projects; delete is disabled while one is in use', async () => {
    profiles = [profile({}), profile({ id: 'blog', label: 'Blog', inUse: true, openTabs: ['browser-1'] })];
    await mount(status());
    expect(q('[data-browser-profile="shop"]')!.textContent).toContain('3 MB on disk');
    expect(q('[data-browser-profile="blog"]')!.textContent).toContain('In use by 1 open panel');
    expect(q<HTMLButtonElement>('[data-browser-profile-delete="blog"]')!.disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-browser-profile-delete="shop"]')!.disabled).toBe(false);
  });

  it('delete asks first, then calls Rust and reports pending restart', async () => {
    profiles = [profile({})];
    deleteResult = { id: 'shop', removedStore: false, removalPendingRestart: true, wiped: true };
    await mount(status());
    q('[data-browser-profile-delete="shop"]')!.click();
    expect(calls('browser_profile_delete')).toHaveLength(0);
    q('[data-browser-profile-confirm="shop"]')!.click();
    await settle();
    expect(calls('browser_profile_delete')).toEqual([['browser_profile_delete', { id: 'shop' }]]);
    const msg = q('[data-browser-profile-message]')!;
    expect(msg.getAttribute('data-browser-profile-message')).toBe('ok');
    expect(msg.textContent).toContain('removed the next time Astral starts');
  });

  it('a delete with a warning is shown as a warning, never as a clean delete', async () => {
    profiles = [profile({})];
    deleteResult = {
      id: 'shop',
      removedStore: false,
      removalPendingRestart: true,
      wiped: false,
      warning: 'WebKit did not confirm the data was removed.',
    };
    await mount(status());
    q('[data-browser-profile-delete="shop"]')!.click();
    q('[data-browser-profile-confirm="shop"]')!.click();
    await settle();
    const msg = q('[data-browser-profile-message]')!;
    expect(msg.getAttribute('data-browser-profile-message')).toBe('warn');
    expect(msg.getAttribute('role')).toBe('alert');
    expect(msg.textContent).toContain('WebKit did not confirm the data was removed.');
    expect(msg.textContent).not.toContain('was deleted');
  });

  it("Rust's refusal is shown", async () => {
    profiles = [profile({})];
    deleteResult = new Error('profile shop is in use by browser-9 — close those tabs first');
    await mount(status());
    q('[data-browser-profile-delete="shop"]')!.click();
    q('[data-browser-profile-confirm="shop"]')!.click();
    await settle();
    expect(q('[data-browser-profile-message="error"]')!.textContent).toContain('close those tabs first');
  });
});
