// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The zoom pill in a browser panel's address bar and its popover, rendered for
 * real with a mocked `browser_tab_set_zoom`. Runs only under
 * `apps/desktop/vitest.solid.config.ts`. Not proven here: that a real webview
 * zooms.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { ZoomPill } = await import('./ZoomPill');
const { zoomTab, tabZoom } = await import('../../store/browser-zoom');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args: { factor: number }) =>
    cmd === 'browser_tab_set_zoom' ? args.factor : undefined);
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  document.body.innerHTML = '';
});

describe('ZoomPill', () => {
  it('is absent at 100 %, appears when zoomed, and the popover steps and resets', async () => {
    dispose = render(() => <ZoomPill panelId="p1" />, host);
    expect(host.querySelector('[data-zoom-pill]')).toBeNull();

    await zoomTab('p1', 'in');
    await flush();
    const pill = host.querySelector<HTMLButtonElement>('[data-zoom-pill]')!;
    expect(pill.textContent).toBe('110%');
    expect(pill.getAttribute('aria-label')).toBe('Zoom 110%');
    expect(invoke).toHaveBeenCalledWith('browser_tab_set_zoom', { tabId: 'p1', factor: 1.1 });

    pill.click();
    await flush();
    const box = document.querySelector('[data-zoom-popover]')!;
    expect(box.getAttribute('role')).toBe('dialog');
    (box.querySelector('[data-zoom-in]') as HTMLButtonElement).click();
    await flush();
    expect(box.querySelector('[data-zoom-percent]')!.textContent).toBe('125%');
    (box.querySelector('[data-zoom-out]') as HTMLButtonElement).click();
    await flush();
    expect(tabZoom('p1')).toBe(1.1);

    (box.querySelector('[data-zoom-reset]') as HTMLButtonElement).click();
    await flush();
    expect(tabZoom('p1')).toBe(1);
    expect(document.querySelector('[data-zoom-popover]')).toBeNull();
    expect(host.querySelector('[data-zoom-pill]')).toBeNull();
  });

  it('closes the popover on Escape', async () => {
    dispose = render(() => <ZoomPill panelId="p2" />, host);
    await zoomTab('p2', 'out');
    await flush();
    host.querySelector<HTMLButtonElement>('[data-zoom-pill]')!.click();
    await flush();
    expect(document.querySelector('[data-zoom-popover]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
    expect(document.querySelector('[data-zoom-popover]')).toBeNull();
  });
});
