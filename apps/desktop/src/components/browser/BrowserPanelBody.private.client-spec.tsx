// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Private browsing (#213) in the browser panel: the marker, the violet address
 * bar and the first-use hint appear only for ephemeral panels. Run with
 * apps/desktop/vitest.solid.config.ts. Not proven here: colours in a real
 * webview, or contrast beyond the token test.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const FloatingPanel = (await import('../canvas/FloatingPanel')).default;
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');
import type { TabProfile } from '../../lib/commands';

let dispose: (() => void) | undefined;
const settle = () => new Promise((r) => setTimeout(r, 20));
const q = (sel: string) => document.querySelector<HTMLElement>(sel);

beforeEach(() => {
  setLanguage('en');
  localStorage.clear();
  dataStore.clear();
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

async function mountBody(profile?: TabProfile) {
  const id = dataStore.spawnBrowserPanel('https://example.test/', profile ? { profile } : {});
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <BrowserPanelBody panelId={id} initialUrl="https://example.test/" minimized={false} profile={profile} onResizeStart={() => {}} />, host);
  await settle();
  return id;
}

async function mountPanel(profile?: TabProfile) {
  const id = dataStore.spawnBrowserPanel('https://example.test/', profile ? { profile } : {});
  const panel = dataStore.panels.find((p) => p.id === id)!;
  const host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <FloatingPanel panel={panel} />, host);
  await settle();
}

describe('private panel look', () => {
  it('shows the address-bar marker and the hint on an empty private panel', async () => {
    await mountBody({ kind: 'ephemeral' });
    expect(q('[data-private-address-icon]')).not.toBeNull();
    const hint = q('[data-private-hint]')!;
    expect(hint.textContent).toContain('no history, cookies, passwords or session');
    expect(hint.textContent).toContain('employer');
  });

  it('shows neither on a normal or a project panel', async () => {
    await mountBody();
    expect(q('[data-private-address-icon]')).toBeNull();
    expect(q('[data-private-hint]')).toBeNull();
    dispose?.();
    document.body.innerHTML = '';
    await mountBody({ kind: 'project', id: 'shop' });
    expect(q('[data-private-hint]')).toBeNull();
  });

  it('dismissing the hint hides it and remembers the choice', async () => {
    await mountBody({ kind: 'ephemeral' });
    q('[data-private-hint-dismiss]')!.click();
    await settle();
    expect(q('[data-private-hint]')).toBeNull();
    dispose?.();
    document.body.innerHTML = '';
    await mountBody({ kind: 'ephemeral' });
    expect(q('[data-private-hint]')).toBeNull();
  });

  it('the panel frame and header badge are private only for ephemeral panels', async () => {
    await mountPanel({ kind: 'ephemeral' });
    expect(q('[data-private-panel="true"]')).not.toBeNull();
    const badge = q('[data-profile-badge="ephemeral"]')!;
    expect(badge.getAttribute('aria-label')).toBe('Private: nothing is saved when it closes');
    expect(badge.textContent).toContain('Private');
    dispose?.();
    document.body.innerHTML = '';
    await mountPanel({ kind: 'project', id: 'shop' });
    expect(q('[data-private-panel]')).toBeNull();
    expect(q('[data-profile-badge="ephemeral"]')).toBeNull();
    dispose?.();
    document.body.innerHTML = '';
    await mountPanel();
    expect(q('[data-private-panel]')).toBeNull();
    expect(q('[data-profile-badge]')).toBeNull();
  });
});
