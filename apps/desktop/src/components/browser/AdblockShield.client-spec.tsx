// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The ad-blocking shield with mocked `adblock_*` commands. Runs only under
 * `apps/desktop/vitest.solid.config.ts`. Not proven here: a real page being
 * blocked or reloaded, or how the popover looks over a live webview.
 */
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { AdblockShield } = await import('./AdblockShield');
const { resetAdblockStatusForTests } = await import('../../store/adblock');

interface Site { host: string; enabled: boolean; setBy: 'site' | 'global'; exempt: boolean }
let status: Record<string, unknown>;
let site: Site;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const shield = () => document.querySelector<HTMLButtonElement>('[data-adblock-shield]');
const popover = () => document.querySelector<HTMLElement>('[data-adblock-popover]');

async function mount() {
  dispose = render(() => <AdblockShield panelId="p1" url="https://www.example.com/a" />, host);
  await wait();
}

beforeEach(() => {
  resetAdblockStatusForTests();
  status = { enabled: true, supported: true, lists: [], ready: true };
  site = { host: 'example.com', enabled: true, setBy: 'global', exempt: false };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { host: string; state: string }) => {
    if (cmd === 'adblock_status') return status;
    if (cmd === 'adblock_site_state') return site;
    if (cmd === 'adblock_set_site') {
      site = { ...site, enabled: args!.state === 'on', setBy: args!.state === 'inherit' ? 'global' : 'site' };
      return site;
    }
    return undefined;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  document.body.innerHTML = '';
});

describe('AdblockShield', () => {
  it('shows each state from the mocked commands', async () => {
    await mount();
    expect(shield()!.dataset.adblockKind).toBe('on');
    expect(shield()!.getAttribute('aria-label')).toBe('Ad blocking');
    dispose?.();

    site = { ...site, enabled: false, setBy: 'site' };
    await mount();
    expect(shield()!.dataset.adblockKind).toBe('off');
    dispose?.();

    site = { ...site, enabled: false, exempt: true };
    await mount();
    expect(shield()!.dataset.adblockKind).toBe('exempt');
    dispose?.();

    site = { ...site, enabled: true, exempt: false };
    resetAdblockStatusForTests();
    status = { ...status, ready: false };
    await mount();
    expect(shield()!.dataset.adblockKind).toBe('lists');
    expect(shield()!.title).toBe('Lists not downloaded yet');
    dispose?.();

    resetAdblockStatusForTests();
    status = { ...status, supported: false, ready: false };
    await mount();
    expect(shield()!.dataset.adblockKind).toBe('unsupported');
  });

  it('renders nothing when the page is not on the web', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'adblock_site_state') throw new Error('not a web page');
      return status;
    });
    await mount();
    expect(shield()).toBeNull();
  });

  it('opens a popover marked data-native-shell and toggles the site', async () => {
    await mount();
    shield()!.click();
    await wait();
    expect(popover()).not.toBeNull();
    expect(popover()!.hasAttribute('data-native-shell')).toBe(true);
    expect(popover()!.textContent).toContain('Set by: Global setting');
    document.querySelector<HTMLButtonElement>('[data-adblock-switch]')!.click();
    await wait();
    expect(calls('adblock_set_site')[0][1]).toEqual({ host: 'example.com', state: 'off' });
    expect(popover()!.textContent).toContain('Set by: this site');
    document.querySelector<HTMLButtonElement>('[data-adblock-reset]')!.click();
    await wait();
    expect(calls('adblock_set_site')[1][1]).toEqual({ host: 'example.com', state: 'inherit' });
    expect(document.querySelector('[data-adblock-reset]')).toBeNull();
  });

  it('disables the switch for an exempt site', async () => {
    site = { ...site, enabled: false, exempt: true };
    await mount();
    shield()!.click();
    await wait();
    expect(document.querySelector<HTMLButtonElement>('[data-adblock-switch]')!.disabled).toBe(true);
    expect(calls('adblock_set_site')).toHaveLength(0);
  });

  it('closes on Escape', async () => {
    await mount();
    shield()!.click();
    await wait();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait();
    expect(popover()).toBeNull();
  });
});
