// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The update offer's release notes in Settings → General, rendered for real
 * (Solid client build).
 *
 * Pins: CHANGELOG Markdown notes become localized section headings and bullet
 * lists with inline `code`; a legacy one-line note is shown as a sentence; the
 * block is a capped, scrollable region; markup in notes is shown as text.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: UpdateRow } = await import('./UpdateRow');
const updates = await import('../../store/updates');
const { resetWhatsNewStore } = await import('../../store/whats-new');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

async function mountWithNotes(notes: string | null): Promise<void> {
  updates.setUpdateBridge({
    check: async () => ({
      current_version: '0.1.10',
      state: 'available',
      available: { version: '0.1.11', notes, date: '2026-11-03' },
      detail: null,
      requires_privileges: false,
    }),
    install: async () => {},
    onProgress: async () => () => {},
  });
  dispose = render(() => <UpdateRow />, host);
  await settle();
}

const notesBox = () => host.querySelector<HTMLElement>('[data-update-notes]');

beforeEach(() => {
  setLanguage('es');
  updates.resetUpdateStore();
  resetWhatsNewStore();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  updates.setUpdateBridge(null);
  setLanguage('en');
});

describe('UpdateRow release notes', () => {
  it('renders CHANGELOG markdown as localized sections with code', async () => {
    await mountWithNotes('### Added\n\n- New `xtask` command.\n- Second item.\n\n### Fixed\n\n- A bug.\n\n### Performance\n\n- Faster.');
    const box = notesBox()!;
    expect(box).not.toBeNull();
    const headings = [...box.querySelectorAll('[data-update-notes-section]')].map((h) => h.textContent);
    // Known titles are localized; an unknown one is shown as written.
    expect(headings).toEqual(['Nuevo', 'Arreglado', 'Performance']);
    expect(box.querySelectorAll('li')).toHaveLength(4);
    expect(box.querySelector('code')?.textContent).toBe('xtask');
    expect(box.textContent).not.toContain('###');
    expect(box.textContent).not.toContain('`');
  });

  it('is a capped, keyboard-scrollable region', async () => {
    await mountWithNotes('### Added\n\n- One.');
    const box = notesBox()!;
    expect(box.getAttribute('role')).toBe('region');
    expect(box.getAttribute('tabindex')).toBe('0');
    expect(box.getAttribute('aria-label')).toContain('0.1.11');
    expect(box.style.maxHeight).toBe('160px');
    expect(box.style.overflowY).toBe('auto');
  });

  it('shows a legacy one-line note as a sentence, not a list', async () => {
    await mountWithNotes('chore(release): v0.1.11');
    const box = notesBox()!;
    expect(box.querySelector('ul')).toBeNull();
    expect(box.querySelector('[data-update-notes-section]')).toBeNull();
    expect(box.textContent).toBe('chore(release): v0.1.11');
  });

  it('draws nothing for absent or blank notes', async () => {
    await mountWithNotes('  \n ');
    expect(notesBox()).toBeNull();
    expect(host.textContent).toContain('0.1.11');
  });

  it('never renders markup in notes', async () => {
    await mountWithNotes('- <img src=x onerror=alert(1)>');
    const box = notesBox()!;
    expect(box.querySelector('img')).toBeNull();
    expect(box.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('UpdateRow failures and notes', () => {
  const available = (requires_privileges: boolean) => ({
    current_version: '0.1.10',
    state: 'available' as const,
    available: { version: '0.1.11', notes: null, date: '2026-11-03' },
    detail: null,
    requires_privileges,
  });

  it('keeps the restart and privileges notes visible while an update is offered', async () => {
    setLanguage('en');
    updates.setUpdateBridge({
      check: async () => available(true),
      install: async () => {},
      onProgress: async () => () => {},
    });
    dispose = render(() => <UpdateRow />, host);
    await settle();
    expect(host.querySelector('[data-update-restart-note]')?.textContent).toContain('restarts itself');
    expect(host.querySelector('[data-update-privileges-note]')?.textContent).toContain('password');
  });

  it('retries the operation that failed last: install fails, then a check fails, Retry re-checks', async () => {
    setLanguage('en');
    let checks = 0;
    let installs = 0;
    let checkFails = false;
    updates.setUpdateBridge({
      check: async () => {
        checks++;
        if (checkFails) throw new Error('offline');
        return available(false);
      },
      install: async () => {
        installs++;
        throw new Error('disk full');
      },
      onProgress: async () => () => {},
    });
    dispose = render(() => <UpdateRow />, host);
    await settle();

    const installButton = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Update now')!;
    installButton.click();
    await settle();
    expect(host.querySelector('[data-settings-callout]')?.textContent).toContain('could not install');

    checkFails = true;
    await updates.checkForUpdate({ force: true });
    await settle();
    const callout = host.querySelector('[data-settings-callout]')!;
    expect(callout.textContent).toContain('could not check');

    const checksBefore = checks;
    host.querySelector<HTMLElement>('[data-settings-callout-retry]')!.click();
    await settle();
    expect(checks).toBe(checksBefore + 1);
    expect(installs).toBe(1);
  });
});
