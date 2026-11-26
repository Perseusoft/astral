// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The BOOKMARKS section of the Workspace sidebar, rendered for real.
 *
 * Pins: the empty state points at the import dialog; the tree shows the two
 * roots (translated), folders and bookmarks with their favicon or a globe; a
 * click opens the bookmark in a new browser panel; each row's "⋯" menu
 * (`role="menu"`, no right-click) renames, moves and deletes — a non-empty
 * folder asks first; the search box swaps the tree for `bookmarks_search`
 * hits; and the sidebar mounts the section. Runs only under
 * `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { BookmarksSection } = await import('./BookmarksSection');
const { default: WorkspaceSidebar } = await import('../panels/WorkspaceSidebar');
const store = await import('../../store/bookmarks');
const { dataStore } = await import('../../store/data');
const { BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID } = await import('../../lib/commands');
import type { Bookmark, BookmarkNode } from '../../lib/commands';

function bm(over: Partial<Bookmark>): Bookmark {
  return {
    id: 'x',
    parentId: BOOKMARKS_BAR_ID,
    kind: 'bookmark',
    title: 'x',
    url: 'https://x.example/',
    position: 1,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    source: 'astral',
    faviconUrl: null,
    ...over,
  };
}
const leaf = (id: string, title: string, url: string, parentId: string, position: number, faviconUrl: string | null = null): BookmarkNode => ({
  ...bm({ id, title, url, parentId, position, faviconUrl }),
  children: [],
});
const folder = (id: string, title: string, parentId: string | null, children: BookmarkNode[], position = 1): BookmarkNode => ({
  ...bm({ id, title, parentId, kind: 'folder', url: null, position }),
  children,
});

let tree: BookmarkNode[] = [];
const fullTree = (): BookmarkNode[] => [
  folder(BOOKMARKS_BAR_ID, 'Bookmarks bar', null, [
    leaf('a', 'Alpha', 'https://alpha.example/', BOOKMARKS_BAR_ID, 1, 'https://alpha.example/favicon.ico'),
    folder('work', 'Work', BOOKMARKS_BAR_ID, [leaf('b', 'Beta', 'https://beta.example/', 'work', 1)], 2),
  ]),
  folder(OTHER_BOOKMARKS_ID, 'Other bookmarks', null, []),
];
const emptyTree = (): BookmarkNode[] => [folder(BOOKMARKS_BAR_ID, 'Bookmarks bar', null, []), folder(OTHER_BOOKMARKS_ID, 'Other bookmarks', null, [])];

function backend(cmd: string, args: Record<string, unknown> = {}): unknown {
  switch (cmd) {
    case 'bookmarks_tree':
      return tree;
    case 'bookmarks_search':
      return String(args.query).toLowerCase().includes('bet') ? [bm({ id: 'b', title: 'Beta', url: 'https://beta.example/', parentId: 'work' })] : [];
    case 'bookmarks_update':
    case 'bookmarks_move':
      return bm({ id: String(args.id) });
    case 'bookmarks_delete':
      return [args.id];
    case 'bookmarks_add':
      return bm({ id: 'f-new', kind: 'folder', url: null });
    default:
      return null;
  }
}

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => backend(cmd, args));
  store.resetBookmarksForTests();
  dataStore.clear();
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
});

async function mount(next: BookmarkNode[]): Promise<void> {
  tree = next;
  await store.refreshBookmarksTree();
  dispose = render(() => <BookmarksSection />, host);
  await settle();
}

function openMenu(key: string): HTMLElement {
  host.querySelector<HTMLButtonElement>(`[data-bookmark-menu-button="${key}"]`)!.click();
  const menu = q(`[data-bookmark-menu="${key}"]`)!;
  expect(menu.getAttribute('role')).toBe('menu');
  return menu;
}
const item = (menu: HTMLElement, id: string) => menu.querySelector<HTMLButtonElement>(`[data-bookmark-menu-item="${id}"]`)!;

describe('empty state', () => {
  it('explains and offers the import dialog', async () => {
    await mount(emptyTree());
    const empty = host.querySelector('[data-bookmarks-empty]')!;
    expect(empty.textContent).toContain('No bookmarks yet');
    expect(host.querySelector('[data-bookmarks-search]')).toBeNull();
    host.querySelector<HTMLButtonElement>('[data-bookmarks-empty-import]')!.click();
    expect(store.importDialogOpen()).toBe(true);
  });
});

describe('the tree', () => {
  it('shows the roots, folders and bookmarks, with favicons or a globe', async () => {
    await mount(fullTree());
    expect(host.querySelector(`[data-bookmark-folder="${BOOKMARKS_BAR_ID}"]`)!.textContent).toContain('Bookmarks bar');
    expect(host.querySelector(`[data-bookmark-folder="${OTHER_BOOKMARKS_ID}"]`)).not.toBeNull();
    const alpha = host.querySelector('[data-bookmark-row="a"]')!;
    expect(alpha.textContent).toContain('Alpha');
    expect(alpha.querySelector('img[data-bookmark-favicon="image"]')!.getAttribute('src')).toBe('https://alpha.example/favicon.ico');
    // Folders other than the roots start closed.
    expect(host.querySelector('[data-bookmark-row="b"]')).toBeNull();
    host.querySelector<HTMLButtonElement>('[data-bookmark-folder-toggle="work"]')!.click();
    const beta = host.querySelector('[data-bookmark-row="b"]')!;
    expect(beta.querySelector('[data-bookmark-favicon="generic"]')).not.toBeNull();
    // The roots have no actions menu (they cannot be renamed, moved or deleted).
    expect(host.querySelector(`[data-bookmark-menu-button="${BOOKMARKS_BAR_ID}"]`)).toBeNull();
    // Count in the header: bookmarks, not folders.
    expect(host.querySelector('[data-workspace-section="bookmarks"]')!.textContent).toContain('2');
  });

  it('opens a bookmark in a new browser panel', async () => {
    await mount(fullTree());
    host.querySelector<HTMLButtonElement>('[data-bookmark-open="a"]')!.click();
    const panel = dataStore.panels.find((p) => p.kind === 'browser');
    expect(panel?.browserUrl).toBe('https://alpha.example/');
  });

  it('collapses with its header', async () => {
    await mount(fullTree());
    host.querySelector<HTMLButtonElement>('[data-workspace-section="bookmarks"]')!.click();
    expect(host.querySelector('[data-bookmark-row="a"]')).toBeNull();
  });
});

describe('row actions (⋯ menu)', () => {
  it('renames inline', async () => {
    await mount(fullTree());
    item(openMenu('a'), 'rename').click();
    await settle();
    const input = host.querySelector<HTMLInputElement>('[data-bookmark-rename]')!;
    input.value = 'Alpha home';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(calls('bookmarks_update')[0][1]).toEqual({ id: 'a', patch: { title: 'Alpha home' } });
  });

  it('moves to another folder, never into itself', async () => {
    await mount(fullTree());
    const menu = openMenu('a');
    item(menu, 'move').click();
    await settle();
    const moveMenu = q('[data-bookmark-menu="a"]')!;
    // The current parent is offered but disabled.
    expect(item(moveMenu, `move:${BOOKMARKS_BAR_ID}`).disabled).toBe(true);
    item(moveMenu, 'move:work').click();
    await settle();
    expect(calls('bookmarks_move')[0][1]).toEqual({ id: 'a', parentId: 'work' });
    expect(q('[data-bookmark-menu="a"]')).toBeNull();

    const folderMenu = openMenu('work');
    item(folderMenu, 'move').click();
    await settle();
    expect(q('[data-bookmark-menu="work"]')!.querySelector('[data-bookmark-menu-item="move:work"]')).toBeNull();
  });

  it('deletes a bookmark at once, and asks first for a folder with things in it', async () => {
    await mount(fullTree());
    item(openMenu('a'), 'delete').click();
    await settle();
    expect(calls('bookmarks_delete')[0][1]).toEqual({ id: 'a' });

    item(openMenu('work'), 'delete').click();
    await settle();
    const confirm = q('[data-bookmark-menu="work"]')!;
    expect(confirm.textContent).toContain('Delete “Work” and the 1 bookmarks inside it?');
    expect(calls('bookmarks_delete')).toHaveLength(1);
    item(confirm, 'confirm-delete').click();
    await settle();
    expect(calls('bookmarks_delete')[1][1]).toEqual({ id: 'work' });
  });

  it('shows a decoded error when a write fails', async () => {
    await mount(fullTree());
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'bookmarks_delete') throw JSON.stringify({ error: 'storage', message: 'locked' });
      return backend(cmd, args);
    });
    item(openMenu('a'), 'delete').click();
    await settle();
    expect(host.querySelector('[data-bookmarks-error]')!.textContent).toContain('The bookmarks database failed');
  });

  it('header menu: new folder in the Bookmarks bar, and Import / export', async () => {
    await mount(fullTree());
    item(openMenu('section'), 'new-folder').click();
    await settle();
    const input = host.querySelector<HTMLInputElement>('[data-bookmark-rename]')!;
    input.value = 'Reading';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(calls('bookmarks_add')[0][1]).toEqual({ input: { kind: 'folder', title: 'Reading', parentId: BOOKMARKS_BAR_ID } });

    item(openMenu('section'), 'import-export').click();
    expect(store.importDialogOpen()).toBe(true);
  });
});

describe('search', () => {
  it('swaps the tree for bookmarks_search hits, and back when cleared', async () => {
    await mount(fullTree());
    const box = host.querySelector<HTMLInputElement>('[data-bookmarks-search]')!;
    box.value = 'bet';
    box.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    expect(calls('bookmarks_search').at(-1)![1]).toEqual({ query: 'bet' });
    const results = host.querySelector('[data-bookmarks-results]')!;
    expect(results.querySelector('[data-bookmark-row="b"]')!.textContent).toContain('beta.example');
    expect(host.querySelector('[data-bookmark-row="a"]')).toBeNull();

    box.value = 'zzz';
    box.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
    await settle();
    expect(host.querySelector('[data-bookmarks-results]')!.textContent).toContain('No bookmarks match');

    box.value = '';
    box.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await settle();
    expect(host.querySelector('[data-bookmarks-results]')).toBeNull();
    expect(host.querySelector('[data-bookmark-row="a"]')).not.toBeNull();
  });
});

describe('in the Workspace sidebar', () => {
  it('is mounted with the other local sections', async () => {
    tree = fullTree();
    await store.refreshBookmarksTree();
    dispose = render(() => <WorkspaceSidebar open onClose={() => {}} />, host);
    await settle();
    expect(host.querySelector('[data-bookmarks-section]')).not.toBeNull();
    // The Library lists Bookmarks collapsed; a click opens it.
    const header = host.querySelector<HTMLButtonElement>('[data-workspace-section="bookmarks"]')!;
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-bookmark-row="a"]')).toBeNull();
    header.click();
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-bookmark-row="a"]')).not.toBeNull();
  });
});
