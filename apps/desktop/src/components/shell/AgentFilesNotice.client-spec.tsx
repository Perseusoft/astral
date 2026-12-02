// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The agent files notice (#167), rendered for real with the IPC mocked: what
 * Astral updated on startup, and the Update button for what is still old.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const { default: AgentFilesNotice } = await import('./AgentFilesNotice');
const store = await import('../../store/agent-files');
const { setLanguage } = await import('../../store/language');

const SKILL = { path: '/h/.claude/skills/astral-testing/SKILL.md', kind: 'skills' as const };

let dispose: (() => void) | undefined;
let unwatch: (() => void) | undefined;
let status: { autoUpdate: boolean; outdated: (typeof SKILL)[]; updated?: unknown };

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const notice = () => document.querySelector<HTMLElement>('[data-testid="agent-files-notice"]');
const button = (label: string) => [...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

async function mount(initial: typeof status) {
  setLanguage('en');
  status = initial;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === 'devmcp_agent_files_status') {
      const out = { ...status };
      delete status.updated; // Rust hands the notice over once
      return out;
    }
    if (cmd === 'devmcp_agent_files_update') {
      status = { autoUpdate: false, outdated: [], updated: { version: '0.2.12', skills: true, instructions: false, failed: 0 } };
      const out = { ...status };
      delete status.updated;
      return out;
    }
    return null;
  });
  handlers.clear();
  store.resetAgentFiles();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  unwatch = store.startAgentFilesWatch();
  await settle();
  dispose = render(() => <AgentFilesNotice />, document.body.appendChild(document.createElement('div')));
  await settle();
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  dispose?.();
  unwatch?.();
  dispose = undefined;
  unwatch = undefined;
  document.body.innerHTML = '';
});

describe('AgentFilesNotice', () => {
  it('says what Astral updated on startup, with the version, and has no Update button', async () => {
    await mount({ autoUpdate: true, outdated: [], updated: { version: '0.2.12', skills: true, instructions: false, failed: 0 } });
    expect(notice()?.textContent).toContain("Updated the Claude Code skill with what's new in 0.2.12.");
    expect(button('Update')).toBeUndefined();
    button('Dismiss')!.click();
    await settle();
    expect(notice()).toBeNull();
  });

  it('names AGENTS.md when that is what changed, and both when both did', async () => {
    await mount({ autoUpdate: true, outdated: [], updated: { version: '0.2.12', skills: false, instructions: true, failed: 0 } });
    expect(notice()?.textContent).toContain("Updated the Astral section of AGENTS.md with what's new in 0.2.12.");
    dispose?.();
    unwatch?.();
    document.body.innerHTML = '';
    await mount({ autoUpdate: true, outdated: [], updated: { version: '0.2.12', skills: true, instructions: true, failed: 1 } });
    expect(notice()?.textContent).toContain('Updated the Claude Code skill and the AGENTS.md section');
    expect(notice()?.textContent).toContain('1 file(s) could not be updated');
  });

  it('shows the event Rust emits after the window was already listening', async () => {
    await mount({ autoUpdate: true, outdated: [] });
    expect(notice()).toBeNull();
    handlers.get('devmcp://agent-files-updated')!({ payload: { version: '0.2.12', skills: true, instructions: false, failed: 0 } });
    await settle();
    expect(notice()?.textContent).toContain('0.2.12');
  });

  it('with auto-update off and an old file, offers Update, and one click calls the command and then says what changed', async () => {
    await mount({ autoUpdate: false, outdated: [SKILL] });
    expect(notice()?.textContent).toContain('Agent files out of date');
    expect(calls('devmcp_agent_files_update')).toHaveLength(0);
    button('Update')!.click();
    await settle();
    expect(calls('devmcp_agent_files_update')).toHaveLength(1);
    expect(notice()?.textContent).toContain("Updated the Claude Code skill with what's new in 0.2.12.");
    expect(button('Update')).toBeUndefined();
  });

  it('keeps the card and shows the error when the update fails', async () => {
    await mount({ autoUpdate: false, outdated: [SKILL] });
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'devmcp_agent_files_update') throw new Error('permission denied');
      return base(cmd);
    });
    button('Update')!.click();
    await settle();
    expect(notice()?.textContent).toContain('Could not update: Error: permission denied');
    expect(button('Update')).toBeDefined();
  });

  it('shows nothing when everything is current, and in Spanish when the app is', async () => {
    await mount({ autoUpdate: true, outdated: [] });
    expect(notice()).toBeNull();
    dispose?.();
    unwatch?.();
    await mount({ autoUpdate: false, outdated: [SKILL] });
    setLanguage('es');
    await settle();
    expect(notice()?.textContent).toContain('Archivos de agente desactualizados');
    expect(button('Actualizar')).toBeDefined();
  });
});
