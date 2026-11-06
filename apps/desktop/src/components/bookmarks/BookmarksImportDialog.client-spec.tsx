// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Bookmarks → Import / export, rendered for real.
 *
 * Pins: detected sources are listed by label with a count and an Import
 * button; a source macOS refused explains Full Disk Access, opens the exact
 * System Settings pane through the opener plugin (on a Mac), and offers the
 * HTML route; an import ends in the added / duplicates / unsupported report;
 * HTML import and export go through the file pickers and the right commands;
 * errors arrive decoded; Escape closes. Runs only under
 * `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const openUrl = vi.fn(async () => {});
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (...args: unknown[]) => openUrl(...(args as [])) }));

const { default: BookmarksImportDialog } = await import('./BookmarksImportDialog');
const store = await import('../../store/bookmarks');
const cmd = await import('../../lib/commands');
import type { ImportSource } from '../../lib/commands';

const SOURCES: ImportSource[] = [
  { id: 'safari', browser: 'safari', profile: null, label: 'Safari', countEstimate: null, available: false, reason: 'needs_full_disk_access' },
  { id: 'chrome:Default', browser: 'chrome', profile: 'Default', label: 'Chrome (Default)', countEstimate: 12, available: true },
];

function backend(name: string): unknown {
  switch (name) {
    case 'bookmarks_import_sources':
      return SOURCES;
    case 'bookmarks_import':
      return { added: 10, skippedDuplicates: 2, skippedUnsupported: 1, folders: 3, folderId: 'f1' };
    case 'bookmarks_export_html':
      return 42;
    case 'bookmarks_tree':
      return [];
    default:
      return null;
  }
}

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const realUA = navigator.userAgent;
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const calls = (name: string) => invoke.mock.calls.filter((c) => c[0] === name);
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function setUserAgent(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (name: string) => backend(name));
  openUrl.mockClear();
  store.resetBookmarksForTests();
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  globalThis.requestAnimationFrame = originalRaf;
  cmd.setBookmarkFilePickers(null);
  setUserAgent(realUA);
});

async function open(): Promise<HTMLElement> {
  dispose = render(() => <BookmarksImportDialog />, host);
  store.openBookmarksImportDialog();
  await settle();
  const dialog = q('[data-bookmarks-dialog]')!;
  expect(dialog.getAttribute('role')).toBe('dialog');
  return dialog;
}

describe('sources', () => {
  it('lists each detected browser with its count; available ones first', async () => {
    const dialog = await open();
    const rows = [...dialog.querySelectorAll<HTMLElement>('[data-bookmarks-source]')];
    expect(rows.map((r) => r.dataset.bookmarksSource)).toEqual(['chrome:Default', 'safari']);
    expect(rows[0].textContent).toContain('Chrome (Default)');
    expect(rows[0].textContent).toContain('12 bookmarks');
    expect(rows[1].textContent).toContain('Needs Full Disk Access');
    expect(rows[1].querySelector('[data-bookmarks-import]')).toBeNull();
  });

  it('imports a source and reports added / duplicates / unsupported', async () => {
    const dialog = await open();
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-import="chrome:Default"]')!.click();
    await settle();
    expect(calls('bookmarks_import')[0][1]).toEqual({ source: 'chrome:Default' });
    const status = dialog.querySelector('[data-bookmarks-status="report"]')!;
    expect(status.textContent).toBe(
      'Imported 10 bookmarks from Chrome (Default). 2 already bookmarked, skipped. 1 unsupported (bookmarklets and the like), skipped.',
    );
  });

  it('says when there was nothing new', async () => {
    invoke.mockImplementation(async (name: string) =>
      name === 'bookmarks_import' ? { added: 0, skippedDuplicates: 12, skippedUnsupported: 0, folders: 0, folderId: null } : backend(name),
    );
    const dialog = await open();
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-import="chrome:Default"]')!.click();
    await settle();
    expect(dialog.querySelector('[data-bookmarks-status]')!.textContent).toContain('Nothing new to import from Chrome (Default).');
  });

  it('shows the decoded error of a failed import', async () => {
    invoke.mockImplementation(async (name: string) => {
      if (name === 'bookmarks_import') throw JSON.stringify({ error: 'source_unreadable', message: 'EIO' });
      return backend(name);
    });
    const dialog = await open();
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-import="chrome:Default"]')!.click();
    await settle();
    expect(dialog.querySelector('[data-bookmarks-status="error"]')!.textContent).toContain('bookmarks file could not be read');
  });
});

describe('Full Disk Access', () => {
  it('explains it, opens the System Settings pane on a Mac, and points to HTML', async () => {
    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15');
    const dialog = await open();
    const fda = dialog.querySelector('[data-bookmarks-fda]')!;
    expect(fda.textContent).toContain('Full Disk Access');
    expect(fda.textContent).toContain('export the bookmarks to an HTML file');
    fda.querySelector<HTMLButtonElement>('[data-bookmarks-open-fda]')!.click();
    await settle();
    expect(openUrl).toHaveBeenCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles');
  });

  it('spells out the path instead when not on a Mac', async () => {
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)');
    const dialog = await open();
    const fda = dialog.querySelector('[data-bookmarks-fda]')!;
    expect(fda.querySelector('[data-bookmarks-open-fda]')).toBeNull();
    expect(fda.textContent).toContain('Privacy & Security → Full Disk Access and turn on Astral');
  });

  it('"Check again" re-lists the sources', async () => {
    const dialog = await open();
    expect(calls('bookmarks_import_sources')).toHaveLength(1);
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-recheck]')!.click();
    await settle();
    expect(calls('bookmarks_import_sources')).toHaveLength(2);
  });

  it('is not shown when every source is readable', async () => {
    invoke.mockImplementation(async (name: string) => (name === 'bookmarks_import_sources' ? [SOURCES[1]] : backend(name)));
    const dialog = await open();
    expect(dialog.querySelector('[data-bookmarks-fda]')).toBeNull();
  });
});

describe('HTML files', () => {
  it('imports the chosen file', async () => {
    const openHtml = vi.fn(async () => '/Users/me/Downloads/bookmarks.html');
    cmd.setBookmarkFilePickers({ openHtml, saveHtml: async () => null });
    const dialog = await open();
    expect(dialog.textContent).toContain('Safari: File → Export → Bookmarks…');
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-import-html]')!.click();
    await settle();
    expect(calls('bookmarks_import')[0][1]).toEqual({ htmlPath: '/Users/me/Downloads/bookmarks.html' });
    expect(dialog.querySelector('[data-bookmarks-status="report"]')!.textContent).toContain('from bookmarks.html');
  });

  it('does nothing when the picker is cancelled', async () => {
    cmd.setBookmarkFilePickers({ openHtml: async () => null, saveHtml: async () => null });
    const dialog = await open();
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-import-html]')!.click();
    await settle();
    expect(calls('bookmarks_import')).toHaveLength(0);
    expect(dialog.querySelector('[data-bookmarks-status]')).toBeNull();
  });

  it('exports to the chosen path', async () => {
    const saveHtml = vi.fn(async (_title: string, _name: string) => '/Users/me/astral.html');
    cmd.setBookmarkFilePickers({ openHtml: async () => null, saveHtml });
    const dialog = await open();
    dialog.querySelector<HTMLButtonElement>('[data-bookmarks-export]')!.click();
    await settle();
    expect(saveHtml.mock.calls[0][1]).toMatch(/^astral-bookmarks-\d{4}-\d{2}-\d{2}\.html$/);
    expect(calls('bookmarks_export_html')[0][1]).toEqual({ path: '/Users/me/astral.html' });
    expect(dialog.querySelector('[data-bookmarks-status="exported"]')!.textContent).toBe('Exported 42 bookmarks.');
  });
});

describe('closing', () => {
  it('Escape closes from anywhere', async () => {
    await open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(q('[data-bookmarks-dialog]')).toBeNull();
    expect(store.importDialogOpen()).toBe(false);
  });
});
