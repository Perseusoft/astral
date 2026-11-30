// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings → Developer → auto-share by origin (#162), rendered for real with
 * every `invoke` watched: the enable switch, adding a local origin, refusing
 * invalid input inline, the warning a public origin needs before it is saved
 * with `confirmedPublic: true`, and removing a rule.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: AutoShareCard } = await import('./AutoShareCard');
const { setLanguage } = await import('../../store/language');
import type { DevMcpAutoShare } from '../../lib/commands';

let store: DevMcpAutoShare;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T & HTMLElement>(sel);
const saves = () => invoke.mock.calls.filter((c) => c[0] === 'devmcp_set_auto_share').map((c) => (c[1] as { autoShare: DevMcpAutoShare }).autoShare);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

async function type(text: string) {
  const input = q<HTMLInputElement>('[data-autoshare-input]')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
async function submit() {
  q<HTMLButtonElement>('[data-autoshare-add]')!.click();
  await settle();
}

beforeEach(async () => {
  setLanguage('en');
  store = { enabled: false, rules: [] };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { autoShare: DevMcpAutoShare }) => {
    if (cmd === 'devmcp_get_auto_share') return structuredClone(store);
    if (cmd === 'devmcp_set_auto_share') {
      store = structuredClone(args!.autoShare);
      return structuredClone(store);
    }
    return null;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <AutoShareCard />, host);
  await settle();
});

afterEach(() => {
  dispose?.();
  host.remove();
});

describe('AutoShareCard', () => {
  it('is off by default and the switch saves the whole setting', async () => {
    const sw = q<HTMLElement>('[data-autoshare-enabled]')!;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    sw.click();
    await settle();
    expect(saves()).toEqual([{ enabled: true, rules: [] }]);
    expect(q('[data-autoshare-enabled]')!.getAttribute('aria-checked')).toBe('true');
    q<HTMLElement>('[data-autoshare-enabled]')!.click();
    await settle();
    expect(saves().at(-1)).toEqual({ enabled: false, rules: [] });
  });

  it('adds a local origin directly, normalised, without a warning', async () => {
    await type(' http://LOCALHOST:8013/ ');
    await submit();
    expect(q('[data-autoshare-confirm]')).toBeNull();
    expect(saves()).toEqual([{ enabled: false, rules: [{ origin: 'http://localhost:8013', confirmedPublic: false }] }]);
    expect(q('[data-autoshare-rule="http://localhost:8013"]')).not.toBeNull();
    expect(q<HTMLInputElement>('[data-autoshare-input]')!.value).toBe('');
  });

  it('rejects wildcards, paths and non-origins inline and saves nothing', async () => {
    for (const [bad, expected] of [
      ['https://*.example.com', 'Wildcards are not allowed'],
      ['http://localhost:8013/app', 'no path'],
      ['hello', 'not an origin'],
      ['ftp://localhost', 'Only http://'],
    ] as const) {
      await type(bad);
      await submit();
      expect(q('[data-autoshare-error]')?.textContent, bad).toContain(expected);
    }
    expect(saves()).toEqual([]);
  });

  it('asks for confirmation before saving a public origin, then saves confirmedPublic', async () => {
    await type('https://Example.com:443');
    await submit();
    expect(saves()).toEqual([]);
    const confirm = q('[data-autoshare-confirm]')!;
    expect(confirm.textContent).toContain('https://example.com');
    expect(confirm.textContent).toContain('never gets your passwords');
    q('[data-autoshare-confirm-ok]')!.click();
    await settle();
    expect(saves()).toEqual([{ enabled: false, rules: [{ origin: 'https://example.com', confirmedPublic: true }] }]);
    expect(q('[data-autoshare-confirm]')).toBeNull();
    expect(q('[data-autoshare-kind="public"]')).not.toBeNull();
  });

  it('cancelling the warning saves nothing', async () => {
    await type('https://example.com');
    await submit();
    q('[data-autoshare-confirm-cancel]')!.click();
    await settle();
    expect(q('[data-autoshare-confirm]')).toBeNull();
    expect(saves()).toEqual([]);
  });

  it('removes an origin with one click', async () => {
    store = { enabled: true, rules: [{ origin: 'http://localhost:8013', confirmedPublic: false }, { origin: 'https://example.com', confirmedPublic: true }] };
    dispose?.();
    host.innerHTML = '';
    dispose = render(() => <AutoShareCard />, host);
    await settle();
    q('[data-autoshare-rule="http://localhost:8013"] [data-autoshare-remove]')!.click();
    await settle();
    expect(saves()).toEqual([{ enabled: true, rules: [{ origin: 'https://example.com', confirmedPublic: true }] }]);
    expect(q('[data-autoshare-rule="http://localhost:8013"]')).toBeNull();
  });

  it('shows Rust\'s refusal inline and keeps the list', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'devmcp_get_auto_share') return { enabled: false, rules: [] };
      throw 'at most 20 auto-share rules';
    });
    await type('http://localhost:8013');
    await submit();
    expect(q('[data-autoshare-error]')?.textContent).toContain('at most 20');
    expect(q('[data-autoshare-rule]')).toBeNull();
  });

  it('says it only applies with Developer mode on and to new tabs', () => {
    expect(host.textContent).toContain('Developer mode is on');
    expect(host.textContent).toContain('new browser tabs');
  });
});
