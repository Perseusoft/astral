// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The pairing dialog, rendered for real, `invoke` watched.
 *
 * What it pins (docs/Astral_Plugins.md §4.3, §6.1, §10.5): the type's default
 * scopes are ticked and writes are not; `plugin_pair_begin` and
 * `plugin_pair_complete` are called with Rust's argument names and the scopes
 * the user left ticked; the code field takes six digits and nothing else; a
 * wrong code says how many attempts are left; an expired one offers a new
 * code; success updates the store. No call ever carries or returns a token.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { PluginPairDialog, cleanCode } = await import('./PluginPairDialog');
const store = await import('../../store/plugins');
const fixtures = await import('../../lib/plugin-fixtures');
const { setLanguage } = await import('../../store/language');
import type { PluginSummary } from '../../lib/commands';

const discovered = (): PluginSummary => fixtures.fixtureMusicSummary({ status: 'discovered', scopes: [], pairedAt: null });

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const onClose = vi.fn();
const onPaired = vi.fn();

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T | null;
const callsTo = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);

function typeCode(value: string) {
  const input = q<HTMLInputElement>('[data-plugin-pair-code]')!;
  input.value = value;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
}

beforeEach(() => {
  // Freeze only the clock. The countdown text ("Expires in 120 s") is computed
  // from Date.now(), so a real clock made it 119/121 on a slow run. Timers stay
  // real because settle() waits on setTimeout.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  setLanguage('en');
  invoke.mockReset();
  onClose.mockReset();
  onPaired.mockReset();
  store.resetPluginsForTests();
  store.upsertPluginSummary(discovered());
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  vi.useRealTimers();
  dispose?.();
  dispose = undefined;
  host.remove();
});

function mount(summary: PluginSummary = discovered()) {
  dispose = render(() => <PluginPairDialog summary={summary} onClose={onClose} onPaired={onPaired} />, host);
}

describe('step 1 — permissions', () => {
  it('ticks the music profile and leaves library:write off', () => {
    mount();
    const box = (scope: string) => q<HTMLInputElement>(`[data-scope="${scope}"]`)!;
    expect(box('player:read').checked).toBe(true);
    expect(box('player:control').checked).toBe(true);
    expect(box('queue:write').checked).toBe(true);
    expect(box('library:read').checked).toBe(true);
    expect(box('library:write').checked).toBe(false);
    expect(q('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true');
  });

  it('asks the plugin for a code with the scopes left ticked', async () => {
    invoke.mockResolvedValue({ pairingId: 'p_1', expiresIn: 120 });
    mount();
    const lib = q<HTMLInputElement>('[data-scope="library:read"]')!;
    lib.checked = false;
    lib.dispatchEvent(new Event('change', { bubbles: true }));
    q<HTMLButtonElement>('[data-plugin-pair-begin]')!.click();
    await settle();
    expect(callsTo('plugin_pair_begin')).toEqual([
      { pluginId: 'homefi', scopes: ['player:read', 'player:control', 'queue:write'] },
    ]);
    expect(q('[data-plugin-pair]')?.getAttribute('data-step')).toBe('code');
    expect(q('[data-plugin-pair-expiry]')?.textContent).toMatch(/120 s/);
  });

  it('refuses to start with nothing ticked', async () => {
    mount({ ...discovered(), offeredScopes: ['player:read'] });
    const only = q<HTMLInputElement>('[data-scope="player:read"]')!;
    only.checked = false;
    only.dispatchEvent(new Event('change', { bubbles: true }));
    q<HTMLButtonElement>('[data-plugin-pair-begin]')!.click();
    await settle();
    expect(callsTo('plugin_pair_begin')).toEqual([]);
    expect(q('[data-plugin-pair-error]')?.textContent).toBe('Choose at least one permission.');
  });

  it('a 429 shows a countdown and holds the button until it is over (SDK C2)', async () => {
    invoke.mockRejectedValueOnce('{"error":"rate_limited","message":"Wait","retry_after_ms":42000}');
    mount();
    q<HTMLButtonElement>('[data-plugin-pair-begin]')!.click();
    await settle();
    expect(q('[data-plugin-pair-wait]')?.textContent).toMatch(/42 s/);
    expect(q<HTMLButtonElement>('[data-plugin-pair-begin]')!.disabled).toBe(true);
    q<HTMLButtonElement>('[data-plugin-pair-begin]')!.click();
    await settle();
    expect(callsTo('plugin_pair_begin')).toHaveLength(1);
  });

  it('says so when the plugin has pairing switched off', async () => {
    invoke.mockRejectedValue('{"error":"pairing_disabled","message":"off"}');
    mount();
    q<HTMLButtonElement>('[data-plugin-pair-begin]')!.click();
    await settle();
    expect(q('[data-plugin-pair-error]')?.textContent).toContain('Allow Astral');
    expect(q('[data-plugin-pair]')?.getAttribute('data-step')).toBe('scopes');
  });
});

describe('step 2 — the code', () => {
  async function toCodeStep() {
    invoke.mockResolvedValueOnce({ pairingId: 'p_1', expiresIn: 120 });
    mount();
    q<HTMLButtonElement>('[data-plugin-pair-begin]')!.click();
    await settle();
  }

  it('takes six digits and nothing else', async () => {
    expect(cleanCode('482 913')).toBe('482913');
    expect(cleanCode('48-29-13-77')).toBe('482913');
    await toCodeStep();
    typeCode('48a29');
    expect(q<HTMLInputElement>('[data-plugin-pair-code]')!.value).toBe('4829');
    expect(q<HTMLButtonElement>('[data-plugin-pair-submit]')!.disabled).toBe(true);
    typeCode('482913');
    expect(q<HTMLButtonElement>('[data-plugin-pair-submit]')!.disabled).toBe(false);
  });

  it('a wrong code says how many attempts are left and clears the field', async () => {
    await toCodeStep();
    invoke.mockRejectedValueOnce('{"error":"code_invalid","message":"Wrong code","attempts_left":2}');
    typeCode('111111');
    q<HTMLButtonElement>('[data-plugin-pair-submit]')!.click();
    await settle();
    expect(q('[data-plugin-pair-error]')?.textContent).toBe('That code is not right. Attempts left: 2.');
    expect(q<HTMLInputElement>('[data-plugin-pair-code]')!.value).toBe('');
  });

  it('the third wrong code ends the pairing and offers to start again (SDK C3)', async () => {
    await toCodeStep();
    invoke.mockRejectedValueOnce('{"error":"code_invalid","message":"Wrong code","attempts_left":0}');
    typeCode('111111');
    q<HTMLButtonElement>('[data-plugin-pair-submit]')!.click();
    await settle();
    expect(q('[data-plugin-pair-error]')?.textContent).toContain('closed this pairing');
    expect(q('[data-plugin-pair-submit]')).toBeNull();
    expect(q('[data-plugin-pair-renew]')).not.toBeNull();
  });

  it('an expired code offers a new one', async () => {
    await toCodeStep();
    invoke.mockRejectedValueOnce('{"error":"pairing_expired","message":"gone"}');
    typeCode('111111');
    q<HTMLButtonElement>('[data-plugin-pair-submit]')!.click();
    await settle();
    expect(q('[data-plugin-pair-renew]')).not.toBeNull();
    invoke.mockResolvedValueOnce({ pairingId: 'p_2', expiresIn: 60 });
    q<HTMLButtonElement>('[data-plugin-pair-renew]')!.click();
    await settle();
    expect(callsTo('plugin_pair_begin')).toHaveLength(2);
    expect(q('[data-plugin-pair-submit]')).not.toBeNull();
  });

  it('the right code connects: Rust argument names, store updated, no token anywhere', async () => {
    await toCodeStep();
    const paired = fixtures.fixtureMusicSummary({ scopes: ['player:read', 'player:control', 'queue:write', 'library:read'] });
    invoke.mockResolvedValueOnce(paired);
    typeCode(fixtures.FIXTURE_CODE);
    q<HTMLButtonElement>('[data-plugin-pair-submit]')!.click();
    await settle();
    expect(callsTo('plugin_pair_complete')).toEqual([
      {
        pluginId: 'homefi',
        pairingId: 'p_1',
        code: '123456',
        scopes: ['player:read', 'player:control', 'queue:write', 'library:read'],
      },
    ]);
    expect(store.pluginsStore.get('homefi')?.status).toBe('connected');
    expect(onPaired).toHaveBeenCalledTimes(1);
    expect(q('[data-plugin-pair-done]')).not.toBeNull();
    expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/token/i);
  });

  it('Escape closes', async () => {
    await toCodeStep();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
