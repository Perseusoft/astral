// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * New private window (#213): the topbar button and Cmd/Ctrl+Shift+N open a browser
 * panel on the ephemeral profile. Run with apps/desktop/vitest.solid.config.ts.
 * Not proven here: that the real webview gets a private store.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: Topbar } = await import('./Topbar');
const { dataStore } = await import('../../store/data');
const { installPrivateWindowShortcut } = await import('../../store/browser-profiles');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
const settle = () => new Promise((r) => setTimeout(r, 10));
const privatePanels = () => dataStore.panels.filter((p) => p.kind === 'browser' && p.browserProfile?.kind === 'ephemeral');

beforeEach(() => {
  setLanguage('en');
  dataStore.clear();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

describe('New private window', () => {
  it('the topbar button opens an ephemeral browser panel, with its label and shortcut in the tooltip', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    dispose = render(() => <Topbar chatHidden={false} onShowChat={() => {}} />, host);
    await settle();
    const btn = document.querySelector<HTMLButtonElement>('[data-private-new]')!;
    expect(btn.getAttribute('aria-label')).toBe('New private window');
    expect(btn.title).toContain('Ctrl+Shift+N');
    btn.click();
    expect(privatePanels()).toHaveLength(1);
  });

  it('Cmd+Shift+N and Ctrl+Shift+N open an ephemeral panel; a plain Cmd+N does not', () => {
    const off = installPrivateWindowShortcut(window);
    const press = (init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    press({ key: 'n', code: 'KeyN', metaKey: true });
    expect(privatePanels()).toHaveLength(0);
    press({ key: 'N', code: 'KeyN', metaKey: true, shiftKey: true });
    press({ key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true });
    expect(privatePanels()).toHaveLength(2);
    off();
    press({ key: 'N', code: 'KeyN', metaKey: true, shiftKey: true });
    expect(privatePanels()).toHaveLength(2);
  });

  it('the native menu route opens one panel, and a keydown that follows the same press is dropped', async () => {
    const { shouldOpenPrivate } = await import('../../store/browser-profiles');
    const t = Date.now() + 60_000;
    expect(shouldOpenPrivate('menu', t)).toBe(true);
    expect(shouldOpenPrivate('dom', t + 20)).toBe(false);
    expect(shouldOpenPrivate('dom', t + 1_000)).toBe(true);
    expect(shouldOpenPrivate('dom', t + 1_010)).toBe(true);
  });
});
