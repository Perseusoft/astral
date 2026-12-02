// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings → Developer → Upload folders (#151), rendered for real with every
 * `invoke` watched: the list, adding through the folder picker, removing, the
 * per-folder ".gitignore" switch, Rust's refusal shown inline, and a folder
 * that no longer exists marked.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: UploadFoldersCard } = await import('./UploadFoldersCard');
const { setLanguage } = await import('../../store/language');
const commands = await import('../../lib/commands');
import type { UploadFolder } from '../../lib/commands';

let store: UploadFolder[];
let addError: string | null;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T & HTMLElement>(sel);
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const folder = (path: string, over: Partial<UploadFolder> = {}): UploadFolder => ({
  path,
  allowIgnored: false,
  addedAt: 1,
  exists: true,
  ...over,
});

beforeEach(async () => {
  setLanguage('en');
  store = [folder('/Users/dev/assets'), folder('/Users/dev/gone', { exists: false })];
  addError = null;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { path: string; allowIgnored?: boolean }) => {
    if (cmd === 'upload_folders_list') return store.map((f) => ({ ...f }));
    if (cmd === 'upload_folders_add') {
      if (addError) throw addError;
      const existing = store.find((f) => f.path === args!.path);
      if (existing) existing.allowIgnored = !!args!.allowIgnored;
      else store.push(folder(args!.path, { allowIgnored: !!args!.allowIgnored }));
      return null;
    }
    if (cmd === 'upload_folders_remove') {
      store = store.filter((f) => f.path !== args!.path);
      return null;
    }
    return null;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <UploadFoldersCard />, host);
  await settle();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  commands.setFolderPicker(null);
});

describe('upload folders', () => {
  it('lists the folders with the fixed hidden-files note', () => {
    expect(q('[data-upload-folder="/Users/dev/assets"]')).not.toBeNull();
    expect(q('[data-upload-folders-note]')!.textContent).toBe('Hidden files (.env, .git, …) are never uploaded.');
    expect(q('[data-upload-folder="/Users/dev/assets"] [data-upload-folder-missing]')).toBeNull();
  });

  it('marks a folder that no longer exists', () => {
    const row = q('[data-upload-folder="/Users/dev/gone"]')!;
    expect(row.getAttribute('data-exists')).toBe('false');
    expect(row.querySelector('[data-upload-folder-missing]')!.textContent).toBe('Folder not found');
  });

  it('adds the folder chosen in the picker with the flag off, and nothing when cancelled', async () => {
    let next: string | null = null;
    commands.setFolderPicker(async () => next);
    q<HTMLButtonElement>('[data-upload-folders-pick]')!.click();
    await settle();
    expect(calls('upload_folders_add')).toEqual([]);

    next = '/Users/dev/photos';
    q<HTMLButtonElement>('[data-upload-folders-pick]')!.click();
    await settle();
    expect(calls('upload_folders_add')).toEqual([{ path: '/Users/dev/photos', allowIgnored: false }]);
    expect(q('[data-upload-folder="/Users/dev/photos"]')).not.toBeNull();
    expect(q('[data-upload-folders-error]')).toBeNull();
  });

  it('shows the reason Rust gives when a folder is refused', async () => {
    addError = 'the home folder cannot be an upload folder';
    commands.setFolderPicker(async () => '/Users/dev');
    q<HTMLButtonElement>('[data-upload-folders-pick]')!.click();
    await settle();
    expect(q('[data-upload-folders-error]')!.textContent).toBe(
      'Could not add the folder: the home folder cannot be an upload folder',
    );
    expect(q('[data-upload-folder="/Users/dev"]')).toBeNull();
  });

  it('removes a folder', async () => {
    q<HTMLButtonElement>('[data-upload-folder="/Users/dev/assets"] [data-upload-folder-remove]')!.click();
    await settle();
    expect(calls('upload_folders_remove')).toEqual([{ path: '/Users/dev/assets' }]);
    expect(q('[data-upload-folder="/Users/dev/assets"]')).toBeNull();
    expect(q('[data-upload-folder="/Users/dev/gone"]')).not.toBeNull();
  });

  it('toggles "allow ignored files" per folder, off by default', async () => {
    const sw = () => q<HTMLButtonElement>('[data-upload-folder="/Users/dev/assets"] [data-upload-folder-ignored]')!;
    expect(sw().getAttribute('aria-checked')).toBe('false');
    sw().click();
    await settle();
    expect(calls('upload_folders_add')).toEqual([{ path: '/Users/dev/assets', allowIgnored: true }]);
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(q<HTMLButtonElement>('[data-upload-folder="/Users/dev/gone"] [data-upload-folder-ignored]')!.getAttribute('aria-checked')).toBe('false');
  });
});
