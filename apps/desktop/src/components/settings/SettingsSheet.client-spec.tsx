// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignal } from 'solid-js';
const { render } = await import('solid-js/web');

/**
 * The Settings sheet as an accessible dialog with real tabs.
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
// The panes are lazy and heavy; the sheet's behaviour does not depend on them.
vi.mock('./GeneralSettings', () => ({ default: () => <div data-testid="pane-general">general</div> }));
vi.mock('./ServicesSettings', () => ({ default: () => <div data-testid="pane-services">services</div> }));
vi.mock('./PluginsSettings', () => ({ default: () => <div>plugins</div> }));
vi.mock('./ByokSettings', () => ({ default: () => <div>keys</div> }));
vi.mock('./PasswordsSettings', () => ({ default: () => <div>passwords</div> }));
vi.mock('./DeveloperSettings', () => ({ default: () => <div>developer</div> }));

const { default: SettingsSheet } = await import('./SettingsSheet');
const { PluginPairDialog } = await import('../plugins/PluginPairDialog');
const { fixtureMusicSummary } = await import('../../lib/plugin-fixtures');
const { setLanguage } = await import('../../store/language');
import type { SettingsTab } from '../../lib/connector-intents';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let opener: HTMLButtonElement;
let closed = 0;
let tab: () => SettingsTab;

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(async () => {
  setLanguage('en');
  closed = 0;
  opener = document.createElement('button');
  opener.textContent = 'Open settings';
  document.body.appendChild(opener);
  opener.focus();
  host = document.createElement('div');
  document.body.appendChild(host);
  const [current, setCurrent] = createSignal<SettingsTab>('general');
  tab = current;
  dispose = render(
    () => <SettingsSheet tab={current()} onTab={setCurrent} onClose={() => { closed++; }} />,
    host,
  );
  await settle();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  opener.remove();
});

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
const key = (target: Element | Document, k: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));

describe('Settings sheet dialog', () => {
  it('is a labelled modal dialog and focuses the selected tab', () => {
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const title = host.querySelector(`#${dialog.getAttribute('aria-labelledby')}`);
    expect(title?.textContent).toBe('Settings');
    expect(document.activeElement).toBe(tabs()[0]);
  });

  it('Escape closes it once', () => {
    key(document.body, 'Escape');
    expect(closed).toBe(1);
  });

  it('Escape already handled by an inner layer does not close it', () => {
    const inner = (e: KeyboardEvent) => e.preventDefault();
    document.body.addEventListener('keydown', inner, true);
    key(document.body, 'Escape');
    document.body.removeEventListener('keydown', inner, true);
    expect(closed).toBe(0);
  });

  it('Tab wraps from the last focusable element to the first', () => {
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    const items = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    items[items.length - 1].focus();
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    dialog.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items[0]);
  });

  it('gives focus back to the opener when it closes', () => {
    expect(document.activeElement).not.toBe(opener);
    dispose?.();
    dispose = undefined;
    expect(document.activeElement).toBe(opener);
  });

  it('the close button is a 28px target that closes the sheet', () => {
    const close = host.querySelector<HTMLButtonElement>('[data-settings-close]')!;
    expect(close.style.width).toBe('28px');
    expect(close.style.height).toBe('28px');
    close.click();
    expect(closed).toBe(1);
  });
});

describe('Settings sheet tabs', () => {
  it('is a tablist of tabs wired to one tabpanel', () => {
    const list = host.querySelector('[role="tablist"]')!;
    expect(list.getAttribute('aria-label')).toBe('Settings sections');
    expect(tabs()).toHaveLength(6);
    const panel = host.querySelector<HTMLElement>('[role="tabpanel"]')!;
    expect(tabs().every((x) => x.getAttribute('aria-controls') === panel.id)).toBe(true);
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs()[0].id);
    expect(tabs().map((x) => x.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
    expect(tabs().map((x) => x.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);
  });

  it('ArrowRight and ArrowLeft move and select, wrapping at the ends', async () => {
    key(tabs()[0], 'ArrowRight');
    await settle();
    expect(tab()).toBe('services');
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[1]);
    expect(host.querySelector('[data-testid="pane-services"]')).not.toBeNull();

    key(tabs()[1], 'ArrowLeft');
    key(tabs()[0], 'ArrowLeft');
    await settle();
    expect(tab()).toBe('developer');
    expect(document.activeElement).toBe(tabs()[5]);
  });

  it('Home and End jump to the first and last tab', async () => {
    key(tabs()[0], 'End');
    await settle();
    expect(tab()).toBe('developer');
    key(tabs()[5], 'Home');
    await settle();
    expect(tab()).toBe('general');
  });
});

describe('Escape with a dialog open inside the sheet', () => {
  it('closes only the pairing dialog, not the sheet', async () => {
    const dialogHost = document.createElement('div');
    document.body.appendChild(dialogHost);
    let dialogClosed = 0;
    const disposeDialog = render(
      () => (
        <PluginPairDialog
          summary={fixtureMusicSummary({ status: 'discovered', scopes: [], pairedAt: null })}
          onClose={() => { dialogClosed++; }}
          onPaired={() => {}}
        />
      ),
      dialogHost,
    );
    await settle();
    key(document.activeElement ?? document.body, 'Escape');
    expect(dialogClosed).toBe(1);
    expect(closed).toBe(0);
    disposeDialog();
    dialogHost.remove();
    // With the dialog gone, Escape closes the sheet again.
    key(document.activeElement ?? document.body, 'Escape');
    expect(closed).toBe(1);
  });
});
