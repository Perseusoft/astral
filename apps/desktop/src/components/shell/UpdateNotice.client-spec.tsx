// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The update notice (#111), rendered for real with a fake update bridge.
 * jsdom does no layout, so the "clear of the input row" checks are on the
 * shared corner host's style and on the DOM order; the real hit test is the
 * browser probe described in the #111 hand-off.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: UpdateNotice } = await import('./UpdateNotice');
const { default: ErrorReportsNotice } = await import('./ErrorReportsNotice');
const updates = await import('../../store/updates');
const errors = await import('../../store/error-reports');
const { nativeOcclusion, watchNativeOccluders } = await import('../../store/native-occlusion');
const { setLanguage } = await import('../../store/language');
const { LAYER, NOTICE_CORNER_BOTTOM_PX } = await import('../../lib/layers');

const status = (version: string | null, notes: string | null = '### Added\n\n- Update notice') => ({
  current_version: '0.2.8',
  state: version ? ('available' as const) : ('up_to_date' as const),
  available: version ? { version, notes, date: null } : null,
  detail: null,
  requires_privileges: false,
});

let next = status('0.3.0');
const install = vi.fn(async (_v: string) => {});
let dispose: (() => void) | undefined;

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const notice = () => document.querySelector<HTMLElement>('[data-testid="update-notice"]');
const button = (label: string) =>
  [...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

beforeEach(async () => {
  setLanguage('en');
  updates.resetUpdateStore();
  install.mockClear();
  next = status('0.3.0');
  updates.setUpdateBridge({
    check: async () => next,
    install,
    onProgress: async () => () => {},
  });
  dispose = render(() => <UpdateNotice />, document.body.appendChild(document.createElement('div')));
  await updates.checkForUpdate({ force: true });
  await settle();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  updates.setUpdateBridge(null);
  document.body.innerHTML = '';
});

describe('UpdateNotice', () => {
  it('shows when a check finds a newer version, with its three buttons', () => {
    expect(notice()?.textContent).toContain('Astral 0.3.0 is available');
    for (const label of ['Update and restart', "What's new", 'Later']) expect(button(label), label).toBeDefined();
  });

  it('stays hidden when there is no update', async () => {
    next = status(null);
    await updates.checkForUpdate({ force: true });
    await settle();
    expect(notice()).toBeNull();
  });

  it("What's new unfolds the notes the updater carries and folds them again", async () => {
    expect(notice()?.querySelector('[data-update-notice-notes]')).toBeNull();
    button("What's new")!.click();
    await settle();
    expect(notice()?.querySelector('[data-update-notice-notes]')?.textContent).toContain('Update notice');
    button('Hide notes')!.click();
    await settle();
    expect(notice()?.querySelector('[data-update-notice-notes]')).toBeNull();
  });

  it('has no notes button when the manifest has no notes', async () => {
    next = status('0.3.1', null);
    await updates.checkForUpdate({ force: true });
    await settle();
    expect(button("What's new")).toBeUndefined();
  });

  it('Later hides it, the same version stays hidden, a different version shows it again', async () => {
    button('Later')!.click();
    await settle();
    expect(notice()).toBeNull();
    await updates.checkForUpdate({ force: true });
    await settle();
    expect(notice()).toBeNull();
    next = status('0.3.1');
    await updates.checkForUpdate({ force: true });
    await settle();
    expect(notice()?.textContent).toContain('Astral 0.3.1 is available');
  });

  it('Update and restart calls the existing install path with the offered version', async () => {
    button('Update and restart')!.click();
    await settle();
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith('0.3.0');
  });

  it('shows the failure inline and keeps the buttons when the install fails', async () => {
    install.mockRejectedValueOnce(new Error('signature mismatch'));
    button('Update and restart')!.click();
    await settle();
    expect(notice()?.textContent).toContain('Could not update: signature mismatch');
    expect(button('Update and restart')!.disabled).toBe(false);
  });

  it('does not show a failed check as "Could not update"', async () => {
    // The offer is still on screen (from the first check) when a later check throws.
    updates.setUpdateBridge({
      check: async () => { throw new Error('updater is not configured'); },
      install,
      onProgress: async () => () => {},
    });
    await updates.checkForUpdate({ force: true });
    await settle();
    expect(updates.updateError()).toBe('updater is not configured');
    expect(notice()).not.toBeNull();
    expect(notice()?.textContent).not.toContain('Could not update');
  });

  it('a check finishing during a download keeps the phase and the disabled buttons; a second install is ignored', async () => {
    let finish: () => void = () => {};
    install.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    button('Update and restart')!.click();
    await settle();
    expect(updates.updatePhase()).toBe('downloading');
    await updates.checkForUpdate({ force: true });
    await settle();
    expect(updates.updatePhase()).toBe('downloading');
    expect(button('Update and restart')!.disabled).toBe(true);
    await updates.installUpdate();
    expect(install).toHaveBeenCalledTimes(1);
    finish();
    await settle();
  });

  it('is tracked as a native-webview occluder although the card itself is not position: fixed', async () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.getAttribute('role') === 'dialog') {
        const r = { x: 16, y: 300, left: 16, top: 300, width: 360, height: 120, right: 376, bottom: 420 };
        return { ...r, toJSON: () => r } as DOMRect;
      }
      return original.call(this);
    };
    nativeOcclusion.resetForTests();
    const stop = watchNativeOccluders(document.body);
    try {
      await settle();
      expect(nativeOcclusion.popupRects()).toEqual([{ x: 16, y: 300, w: 360, h: 120 }]);
    } finally {
      stop();
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it('shows progress and disables the buttons while downloading', async () => {
    let finish: () => void = () => {};
    install.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    button('Update and restart')!.click();
    await settle();
    expect(notice()?.textContent).toContain('Downloading');
    expect(button('Update and restart')!.disabled).toBe(true);
    expect(button('Later')!.disabled).toBe(true);
    finish();
    await settle();
  });

  it('stacks with the error report notice in one bottom-left host, above the input row, without overlapping', async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const { invoke } = await import('@tauri-apps/api/core');
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'error_reports_list') return [{ id: 'a-1', kind: 'abnormal_exit', occurredAt: '2026-11-22T10:00:00Z', summary: 'x' }];
      if (cmd === 'error_reports_get_consent') return 'ask';
      return null;
    });
    errors.showNoticeAgain();
    const stop = errors.startErrorReportsWatch();
    const off = render(() => <ErrorReportsNotice />, document.body.appendChild(document.createElement('div')));
    await settle();
    const hosts = document.querySelectorAll<HTMLElement>('[data-notice-corner]');
    expect(hosts).toHaveLength(1);
    const host = hosts[0];
    const err = host.querySelector<HTMLElement>('[data-testid="error-reports-notice"]');
    expect(err).not.toBeNull();
    expect(host.contains(notice())).toBe(true);
    // Same flex column, distinct order: the browser lays them out one above the other.
    expect(host.style.flexDirection).toBe('column');
    expect(err!.style.order).not.toBe(notice()!.style.order);
    // Solid's Portal wrapper must not be the flex item, or `order` would do nothing.
    expect(err!.parentElement!.style.display).toBe('contents');
    expect(notice()!.parentElement!.style.display).toBe('contents');
    expect(Number(host.style.zIndex)).toBeGreaterThan(LAYER.inputRow);
    expect(host.style.bottom).toBe(`${NOTICE_CORNER_BOTTOM_PX}px`);
    expect(host.style.left).toBe('16px');
    off();
    stop();
  });
});
