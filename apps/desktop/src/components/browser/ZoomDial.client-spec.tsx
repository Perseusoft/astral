// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The zoom dial with a mocked `browser_tab_set_zoom`. Runs only under
 * `apps/desktop/vitest.solid.config.ts`. Not proven here: a real webview zooming,
 * or a trackpad pinch (which never reaches the frontend).
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return Promise.resolve(() => handlers.delete(name));
  },
}));

const { ZoomDial } = await import('./ZoomDial');
const zoom = await import('../../store/browser-zoom');
const { dataStore } = await import('../../store/data');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let uninstall: (() => void) | undefined;
const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const dial = () => host.querySelector<HTMLElement>('[data-zoom-dial]')!;
const zoomCalls = () => invoke.mock.calls.filter((c) => c[0] === 'browser_tab_set_zoom').map((c) => c[1].factor);
const ptr = (type: string, target: EventTarget, x: number) =>
  target.dispatchEvent(new MouseEvent(type, { clientX: x, button: 0, bubbles: true, cancelable: true }));

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (_c: string, a: { factor: number }) => a.factor);
  localStorage.clear();
  zoom.resetZoomFocus();
  zoom.resetZoomGuard();
  vi.spyOn(dataStore, 'panels', 'get').mockReturnValue([{ id: 'z1', kind: 'browser', minimized: false, zIndex: 1 }] as never);
  uninstall = zoom.installBrowserZoomBridge();
  host = document.createElement('div');
  host.setAttribute('data-browser-panel', 'z1');
  document.body.appendChild(host);
  dispose = render(() => <ZoomDial panelId="z1" />, host);
});
afterEach(async () => {
  dispose?.();
  uninstall?.();
  await zoom.setTabZoom('z1', 1);
  zoom.forgetTabZoom('z1');
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('ZoomDial', () => {
  it('is visible and quiet at 100 %, with slider semantics', () => {
    expect(dial().textContent).toBe('100%');
    expect(dial().hasAttribute('data-zoomed')).toBe(false);
    expect(dial().getAttribute('role')).toBe('slider');
    expect(dial().getAttribute('aria-valuenow')).toBe('100');
    expect(dial().getAttribute('aria-valuetext')).toBe('100%');
    expect(dial().tabIndex).toBe(0);
  });

  it('dragging sideways scrubs through the shortcut steps', async () => {
    ptr('pointerdown', dial(), 100);
    ptr('pointermove', document, 114);
    await flush();
    expect(dial().textContent).toBe('110%');
    ptr('pointermove', document, 143);
    await flush();
    expect(dial().textContent).toBe('150%');
    ptr('pointermove', document, 86);
    ptr('pointerup', document, 86);
    await flush();
    expect(dial().textContent).toBe('90%');
    expect(zoomCalls().at(-1)).toBe(0.9);
    expect(dial().hasAttribute('data-zoomed')).toBe(true);
  });

  it('a click resets to 100 %, a drag does not', async () => {
    await zoom.setTabZoom('z1', 1.5);
    await flush();
    ptr('pointerdown', dial(), 100);
    ptr('pointermove', document, 102); // under the threshold
    ptr('pointerup', document, 102);
    await flush();
    expect(dial().textContent).toBe('100%');

    await zoom.setTabZoom('z1', 1.5);
    ptr('pointerdown', dial(), 100);
    ptr('pointermove', document, 114);
    ptr('pointerup', document, 114);
    await flush();
    expect(dial().textContent).toBe('175%');
  });

  it('the arrow keys change it when focused, Enter resets', async () => {
    const k = (key: string) => dial().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    k('ArrowRight');
    await flush();
    expect(dial().textContent).toBe('110%');
    k('ArrowUp');
    await flush();
    expect(dial().textContent).toBe('125%');
    k('ArrowLeft');
    k('ArrowDown');
    await flush();
    expect(dial().textContent).toBe('100%');
    k('ArrowLeft');
    await flush();
    expect(dial().textContent).toBe('90%');
    k('Enter');
    await flush();
    expect(dial().textContent).toBe('100%');
  });

  it('flashes when a shortcut zooms, and not when the dial itself does', async () => {
    expect(dial().hasAttribute('data-flash')).toBe(false);
    ptr('pointerdown', dial(), 100);
    ptr('pointermove', document, 114);
    ptr('pointerup', document, 114);
    await flush();
    expect(dial().hasAttribute('data-flash')).toBe(false);

    // The menu event acts on the panel the user last used: a focus inside it.
    host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    handlers.get('browser:zoom-shortcut')!({ payload: { action: 'in' } });
    await flush();
    expect(dial().hasAttribute('data-flash')).toBe(true);
    expect(dial().textContent).toBe('125%');
    await flush(800);
    expect(dial().hasAttribute('data-flash')).toBe(false);
  });
});
