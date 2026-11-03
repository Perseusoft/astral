// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');
const { createSignal } = await import('solid-js');

/**
 * "What's new" — the post-update release notes dialog and its Settings entry,
 * rendered for real (Solid client build) with every `invoke` watched.
 *
 * Pins: sections render with localized headings and `code`; every way of
 * closing pending notes calls `whats_new_dismiss`, browsing from Settings never
 * does; the opt-out writes `set_enabled(false)`; null pending or a missing
 * backend shows nothing and throws nothing; onboarding holds pending notes
 * back; the dialog is tracked as a native-webview occluder.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: WhatsNewDialog } = await import('./WhatsNewDialog');
const { default: UpdateRow } = await import('../settings/UpdateRow');
const store = await import('../../store/whats-new');
const { setLanguage } = await import('../../store/language');
const { nativeOcclusion, watchNativeOccluders } = await import('../../store/native-occlusion');
import type { WhatsNew } from '../../lib/commands';

const NOTES: WhatsNew = {
  currentVersion: '0.9.0',
  previousVersion: '0.7.2',
  entries: [
    {
      version: '0.9.0',
      date: '2026-11-03',
      sections: [
        { title: 'Added', items: ['Release notes after an update', 'New `whats_new_pending` command'] },
        { title: 'Fixed', items: ['Crash when `profile` was empty'] },
        { title: 'Performance', items: ['Faster cold start'] },
      ],
    },
    {
      version: '0.8.0',
      date: null,
      sections: [{ title: 'Changed', items: ['Settings layout'] }],
    },
  ],
};

let responses: Record<string, unknown>;
let failing: Set<string>;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

function mountDialog(suppressed?: () => boolean): void {
  dispose = render(() => <WhatsNewDialog suppressed={suppressed?.() ?? false} />, host);
}

beforeEach(() => {
  setLanguage('es');
  responses = {
    whats_new_pending: NOTES,
    whats_new_list: { ...NOTES, previousVersion: null },
    whats_new_get_enabled: true,
  };
  failing = new Set();
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    if (failing.has(cmd)) return Promise.reject(`command ${cmd} not found`);
    return Promise.resolve(cmd in responses ? responses[cmd] : null);
  });
  store.resetWhatsNewStore();
  nativeOcclusion.resetForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  setLanguage('en');
});

describe('pending notes after an update', () => {
  it('renders title, versions, dates, localized section headings and inline code', async () => {
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();

    const d = dialog();
    expect(d).not.toBeNull();
    expect(d!.getAttribute('aria-modal')).toBe('true');
    expect(d!.querySelector('#whats-new-title')!.textContent).toBe('Novedades en Astral 0.9.0');
    expect(d!.textContent).toContain('Actualizado desde 0.7.2');

    const entries = d!.querySelectorAll('[data-whats-new-entry]');
    expect([...entries].map((e) => e.getAttribute('data-whats-new-entry'))).toEqual(['0.9.0', '0.8.0']);
    // Dated entry shows a date; undated one shows only its version.
    expect(entries[0].textContent).toContain('2026');
    expect(entries[1].querySelector('h3')!.parentElement!.textContent).toBe('Versión 0.8.0');

    const headings = [...d!.querySelectorAll('[data-whats-new-section]')].map((h) => h.textContent);
    expect(headings).toEqual(['Nuevo', 'Arreglado', 'Performance', 'Cambios']);

    const codes = [...d!.querySelectorAll('code')].map((c) => c.textContent);
    expect(codes).toEqual(['whats_new_pending', 'profile']);
    expect(d!.querySelector('code')!.parentElement!.textContent).toBe('New whats_new_pending command');

    expect(d!.querySelector('[data-whats-new-ok]')!.textContent).toBe('Entendido');
    expect(d!.querySelector('[data-whats-new-optout]')!.textContent).toContain('No mostrar novedades al actualizar');
  });

  it('localizes headings in English too', async () => {
    setLanguage('en');
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();
    const headings = [...dialog()!.querySelectorAll('[data-whats-new-section]')].map((h) => h.textContent);
    expect(headings).toEqual(['New', 'Fixed', 'Performance', 'Changes']);
    expect(dialog()!.querySelector('#whats-new-title')!.textContent).toBe("What's new in Astral 0.9.0");
  });

  it('"Entendido" calls whats_new_dismiss and closes', async () => {
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();
    dialog()!.querySelector<HTMLButtonElement>('[data-whats-new-ok]')!.click();
    await settle();
    expect(calls('whats_new_dismiss')).toHaveLength(1);
    expect(dialog()).toBeNull();
  });

  it('Escape, the close button and the backdrop all dismiss', async () => {
    mountDialog();

    await store.loadPendingWhatsNew();
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(calls('whats_new_dismiss')).toHaveLength(1);

    await store.loadPendingWhatsNew();
    await settle();
    dialog()!.querySelector<HTMLButtonElement>('[data-whats-new-close]')!.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(calls('whats_new_dismiss')).toHaveLength(2);

    await store.loadPendingWhatsNew();
    await settle();
    document.querySelector<HTMLElement>('[data-whats-new-backdrop]')!.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(calls('whats_new_dismiss')).toHaveLength(3);
  });

  it('the opt-out calls whats_new_set_enabled(false), and unticking turns it back on', async () => {
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();
    const box = dialog()!.querySelector<HTMLButtonElement>('[data-whats-new-optout]')!;
    expect(box.getAttribute('role')).toBe('checkbox');
    expect(box.getAttribute('aria-checked')).toBe('false');

    box.click();
    await settle();
    expect(calls('whats_new_set_enabled')).toEqual([['whats_new_set_enabled', { enabled: false }]]);
    expect(box.getAttribute('aria-checked')).toBe('true');
    // Opting out does not by itself close the dialog or mark it seen.
    expect(dialog()).not.toBeNull();
    expect(calls('whats_new_dismiss')).toHaveLength(0);

    box.click();
    await settle();
    expect(calls('whats_new_set_enabled').at(-1)).toEqual(['whats_new_set_enabled', { enabled: true }]);
  });

  it('null pending shows no dialog', async () => {
    responses.whats_new_pending = null;
    mountDialog();
    await expect(store.loadPendingWhatsNew()).resolves.toBeNull();
    await settle();
    expect(dialog()).toBeNull();
  });

  it('pending with no entries shows no dialog', async () => {
    responses.whats_new_pending = { ...NOTES, entries: [] };
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();
    expect(dialog()).toBeNull();
  });

  it('a rejected invoke (backend without the command) neither throws nor shows anything', async () => {
    failing = new Set(['whats_new_pending', 'whats_new_list', 'whats_new_get_enabled', 'whats_new_dismiss']);
    mountDialog();
    await expect(store.loadPendingWhatsNew()).resolves.toBeNull();
    await expect(store.openReleaseNotes()).resolves.toBe(false);
    await expect(store.loadWhatsNewEnabled()).resolves.toBeNull();
    await settle();
    expect(dialog()).toBeNull();
  });

  it('a rejected dismiss still closes the dialog without an unhandled rejection', async () => {
    failing = new Set(['whats_new_dismiss']);
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();
    dialog()!.querySelector<HTMLButtonElement>('[data-whats-new-ok]')!.click();
    await settle();
    expect(dialog()).toBeNull();
  });

  it('waits while onboarding is up, then appears', async () => {
    const [busy, setBusy] = createSignal(true);
    mountDialog(busy);
    await store.loadPendingWhatsNew();
    await settle();
    expect(dialog()).toBeNull();
    setBusy(false);
    await settle();
    expect(dialog()).not.toBeNull();
  });

  it('focuses "Entendido" on open and traps Tab inside the dialog', async () => {
    mountDialog();
    await store.loadPendingWhatsNew();
    await settle();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const d = dialog()!;
    const ok = d.querySelector<HTMLElement>('[data-whats-new-ok]')!;
    const close = d.querySelector<HTMLElement>('[data-whats-new-close]')!;
    expect(document.activeElement).toBe(ok);

    // Last stop → wraps to first (the close button).
    d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(close);
    // First stop, Shift+Tab → wraps to last.
    d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(ok);
  });

  it('is tracked as a native-webview occluder while open', async () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.getAttribute('role') === 'dialog') {
        const r = { x: 100, y: 80, left: 100, top: 80, width: 560, height: 400, right: 660, bottom: 480 };
        return { ...r, toJSON: () => r } as DOMRect;
      }
      return original.call(this);
    };
    const stop = watchNativeOccluders(document.body);
    try {
      mountDialog();
      await store.loadPendingWhatsNew();
      await settle();
      expect(nativeOcclusion.popupRects()).toEqual([{ x: 100, y: 80, w: 560, h: 400 }]);
      store.closeWhatsNew();
      await settle();
      expect(nativeOcclusion.popupRects()).toEqual([]);
    } finally {
      stop();
      Element.prototype.getBoundingClientRect = original;
    }
  });
});

describe('Settings → General', () => {
  async function mountSettings(): Promise<void> {
    dispose = render(
      () => (
        <>
          <UpdateRow />
          <WhatsNewDialog />
        </>
      ),
      host,
    );
    await settle();
  }

  it('"Ver novedades" opens the latest 5 releases and closing never dismisses', async () => {
    await mountSettings();
    const open = host.querySelector<HTMLButtonElement>('[data-whats-new-open]')!;
    expect(open.textContent).toBe('Ver novedades');
    open.click();
    await settle();

    expect(calls('whats_new_list')).toEqual([['whats_new_list', { limit: 5 }]]);
    expect(calls('whats_new_pending')).toHaveLength(0);
    const d = dialog()!;
    expect(d.getAttribute('data-whats-new-dialog')).toBe('browse');
    // Browsing has no opt-out checkbox; the switch in Settings is right there.
    expect(d.querySelector('[data-whats-new-optout]')).toBeNull();

    d.querySelector<HTMLButtonElement>('[data-whats-new-ok]')!.click();
    await settle();
    expect(dialog()).toBeNull();

    open.click();
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(dialog()).toBeNull();
    expect(calls('whats_new_dismiss')).toHaveLength(0);
  });

  it('closing browsed notes leaves pending notes unseen', async () => {
    await mountSettings();
    await store.loadPendingWhatsNew();
    await store.openReleaseNotes();
    await settle();
    expect(dialog()!.getAttribute('data-whats-new-dialog')).toBe('browse');
    store.closeWhatsNew();
    await settle();
    expect(calls('whats_new_dismiss')).toHaveLength(0);
    expect(dialog()!.getAttribute('data-whats-new-dialog')).toBe('pending');
  });

  it('the "Mostrar novedades al actualizar" switch reflects and writes the preference', async () => {
    await mountSettings();
    expect(calls('whats_new_get_enabled')).toHaveLength(1);
    const sw = host.querySelector<HTMLButtonElement>('[data-whats-new-toggle]')!;
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(host.textContent).toContain('Mostrar novedades al actualizar');

    sw.click();
    await settle();
    expect(calls('whats_new_set_enabled')).toEqual([['whats_new_set_enabled', { enabled: false }]]);
    expect(sw.getAttribute('aria-checked')).toBe('false');
  });

  it('rolls the switch back when Rust refuses the write', async () => {
    failing = new Set(['whats_new_set_enabled']);
    await mountSettings();
    const sw = host.querySelector<HTMLButtonElement>('[data-whats-new-toggle]')!;
    sw.click();
    await settle();
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });

  it('hides the row when the backend has no release-notes commands', async () => {
    failing = new Set(['whats_new_get_enabled']);
    await mountSettings();
    expect(host.querySelector('[data-whats-new-settings]')).toBeNull();
    // The rest of the card is still there.
    expect(host.textContent).toContain('Versión');
  });
});

describe('startup watch', () => {
  it('is a no-op outside a Tauri host', () => {
    vi.useFakeTimers();
    try {
      const stop = store.startWhatsNewWatch();
      vi.advanceTimersByTime(store.WHATS_NEW_STARTUP_DELAY_MS + 10);
      expect(calls('whats_new_pending')).toHaveLength(0);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for pending notes once, after the delay, inside Tauri', () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    vi.useFakeTimers();
    try {
      const stop = store.startWhatsNewWatch();
      expect(calls('whats_new_pending')).toHaveLength(0);
      vi.advanceTimersByTime(store.WHATS_NEW_STARTUP_DELAY_MS);
      expect(calls('whats_new_pending')).toHaveLength(1);
      stop();
    } finally {
      vi.useRealTimers();
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });
});
