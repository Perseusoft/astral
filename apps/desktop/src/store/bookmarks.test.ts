import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The bookmark store's contract with Rust: the IPC argument shapes, the
 * per-URL "is it bookmarked?" cache and its invalidation on
 * `bookmarks:changed`, coalesced tree reloads, and the star flow (add to the
 * Bookmarks bar, or open on the existing bookmark).
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const cmd = await import('../lib/commands');
const store = await import('./bookmarks');

const { BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID } = cmd;

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const calls = (name: string) => invoke.mock.calls.filter((c) => c[0] === name);

function bm(over: Partial<import('../lib/commands').Bookmark> = {}): import('../lib/commands').Bookmark {
  return {
    id: 'b1',
    parentId: BOOKMARKS_BAR_ID,
    kind: 'bookmark',
    title: 'Example',
    url: 'https://example.com/',
    position: 1,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    source: 'astral',
    faviconUrl: null,
    ...over,
  };
}

const roots = () => [
  { ...bm({ id: BOOKMARKS_BAR_ID, parentId: null, kind: 'folder', title: 'Bookmarks bar', url: null }), children: [] },
  { ...bm({ id: OTHER_BOOKMARKS_ID, parentId: null, kind: 'folder', title: 'Other bookmarks', url: null }), children: [] },
];

beforeEach(() => {
  invoke.mockReset();
  store.resetBookmarksForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('IPC wrappers', () => {
  it('send camelCase arguments in the shapes Rust expects', async () => {
    invoke.mockResolvedValue(null);
    await cmd.bookmarksTree();
    await cmd.bookmarksList();
    await cmd.bookmarksList(42);
    await cmd.bookmarksSearch('cafe');
    await cmd.bookmarksSearch('cafe', 5);
    await cmd.bookmarksIsBookmarked('https://a.com');
    await cmd.bookmarksByUrl('https://a.com');
    await cmd.bookmarksAdd({ title: 'A', url: 'https://a.com', parentId: BOOKMARKS_BAR_ID });
    await cmd.bookmarksUpdate('x', { title: 'B' });
    await cmd.bookmarksMove('x', OTHER_BOOKMARKS_ID);
    await cmd.bookmarksMove('x', OTHER_BOOKMARKS_ID, 0);
    await cmd.bookmarksDelete('x');
    await cmd.bookmarksImportSources();
    await cmd.bookmarksImportSource('chrome:Default');
    await cmd.bookmarksImportHtml('/tmp/b.html');
    await cmd.bookmarksExportHtml('/tmp/out.html');
    expect(invoke.mock.calls).toEqual([
      ['bookmarks_tree'],
      ['bookmarks_list', {}],
      ['bookmarks_list', { sinceUpdatedAt: 42 }],
      ['bookmarks_search', { query: 'cafe' }],
      ['bookmarks_search', { query: 'cafe', limit: 5 }],
      ['bookmarks_is_bookmarked', { url: 'https://a.com' }],
      ['bookmarks_by_url', { url: 'https://a.com' }],
      ['bookmarks_add', { input: { title: 'A', url: 'https://a.com', parentId: BOOKMARKS_BAR_ID } }],
      ['bookmarks_update', { id: 'x', patch: { title: 'B' } }],
      ['bookmarks_move', { id: 'x', parentId: OTHER_BOOKMARKS_ID }],
      ['bookmarks_move', { id: 'x', parentId: OTHER_BOOKMARKS_ID, index: 0 }],
      ['bookmarks_delete', { id: 'x' }],
      ['bookmarks_import_sources'],
      ['bookmarks_import', { source: 'chrome:Default' }],
      ['bookmarks_import', { htmlPath: '/tmp/b.html' }],
      ['bookmarks_export_html', { path: '/tmp/out.html' }],
    ]);
  });
});

describe('is-bookmarked cache', () => {
  it('asks once per URL and caches the answer', async () => {
    invoke.mockImplementation(async (c: string) => (c === 'bookmarks_is_bookmarked' ? true : null));
    expect(store.bookmarkedState('https://a.com')).toBeUndefined();
    const [a, b] = await Promise.all([store.ensureBookmarkChecked('https://a.com'), store.ensureBookmarkChecked('https://a.com')]);
    expect(a).toBe(true);
    expect(b).toBe(true);
    await store.ensureBookmarkChecked('https://a.com');
    expect(calls('bookmarks_is_bookmarked')).toHaveLength(1);
    expect(store.bookmarkedState('https://a.com')).toBe(true);
    expect(store.needsBookmarkCheck('https://a.com')).toBe(false);
  });

  it('goes stale (not away) on bookmarks:changed, and is asked again', async () => {
    let answer = true;
    invoke.mockImplementation(async (c: string) => {
      if (c === 'bookmarks_is_bookmarked') return answer;
      if (c === 'bookmarks_tree') return roots();
      return null;
    });
    await store.ensureBookmarkChecked('https://a.com');
    answer = false;
    await store.applyBookmarksChanged({ reason: 'delete', ids: ['b1'] });
    // The star keeps its last answer until the fresh one lands.
    expect(store.bookmarkedState('https://a.com')).toBe(true);
    expect(store.needsBookmarkCheck('https://a.com')).toBe(true);
    expect(await store.ensureBookmarkChecked('https://a.com')).toBe(false);
    expect(store.bookmarkedState('https://a.com')).toBe(false);
    expect(calls('bookmarks_is_bookmarked')).toHaveLength(2);
  });

  it('does not trust an answer that started before a change', async () => {
    let resolve!: (v: boolean) => void;
    invoke.mockImplementation((c: string) => {
      if (c === 'bookmarks_is_bookmarked') return new Promise<boolean>((r) => (resolve = r));
      return Promise.resolve(roots());
    });
    const pending = store.ensureBookmarkChecked('https://a.com');
    store.invalidateBookmarkChecks();
    resolve(true);
    await pending;
    expect(store.bookmarkedState('https://a.com')).toBe(true);
    expect(store.needsBookmarkCheck('https://a.com')).toBe(true);
  });

  it('reads a failed check as not bookmarked', async () => {
    invoke.mockRejectedValue(JSON.stringify({ error: 'storage', message: 'db' }));
    expect(await store.ensureBookmarkChecked('https://a.com')).toBe(false);
  });
});

describe('tree', () => {
  it('coalesces reloads requested while one is in flight into one more', async () => {
    let release!: () => void;
    let n = 0;
    invoke.mockImplementation((c: string) => {
      if (c !== 'bookmarks_tree') return Promise.resolve(null);
      n += 1;
      if (n === 1) return new Promise((r) => (release = () => r(roots())));
      return Promise.resolve(roots());
    });
    const first = store.refreshBookmarksTree();
    void store.refreshBookmarksTree();
    void store.refreshBookmarksTree();
    release();
    await first;
    expect(calls('bookmarks_tree')).toHaveLength(2);
    expect(store.bookmarksTreeView().map((r) => r.id)).toEqual([BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID]);
    expect(store.bookmarksTreeLoaded()).toBe(true);
  });

  it('keeps the error, decoded, when the tree cannot load', async () => {
    invoke.mockRejectedValue(JSON.stringify({ error: 'storage', message: 'locked' }));
    await store.refreshBookmarksTree();
    expect(store.bookmarksTreeError()).toEqual({ code: 'storage', message: 'locked' });
    expect(store.bookmarksTreeLoaded()).toBe(true);
  });
});

describe('writes', () => {
  it('reject with a decoded BookmarkError', async () => {
    invoke.mockRejectedValue(JSON.stringify({ error: 'root_immutable', message: 'no' }));
    await expect(store.updateBookmark(BOOKMARKS_BAR_ID, { title: 'x' })).rejects.toEqual({ code: 'root_immutable', message: 'no' });
  });

  it('refresh the tree after success', async () => {
    invoke.mockImplementation(async (c: string) => (c === 'bookmarks_tree' ? roots() : bm()));
    await store.updateBookmark('b1', { title: 'New' });
    await flush();
    expect(calls('bookmarks_tree').length).toBeGreaterThan(0);
  });
});

describe('the star', () => {
  it('adds an unbookmarked page to the Bookmarks bar and opens the popover', async () => {
    invoke.mockImplementation(async (c: string, args?: { input?: unknown }) => {
      if (c === 'bookmarks_by_url') return [];
      if (c === 'bookmarks_add') return bm({ id: 'new', title: (args!.input as { title: string }).title });
      if (c === 'bookmarks_tree') return roots();
      return null;
    });
    const target = await store.starPage('panel-1', 'https://example.com/', 'Example');
    expect(calls('bookmarks_add')[0][1]).toEqual({ input: { title: 'Example', url: 'https://example.com/', parentId: BOOKMARKS_BAR_ID } });
    expect(target).toMatchObject({ panelId: 'panel-1', created: true, bookmark: { id: 'new' } });
    expect(store.starPopover()).toEqual(target);
    expect(store.bookmarkedState('https://example.com/')).toBe(true);
  });

  it('opens the popover on the existing bookmark without adding another', async () => {
    invoke.mockImplementation(async (c: string) => (c === 'bookmarks_by_url' ? [bm({ id: 'old' })] : null));
    const target = await store.starPage('panel-1', 'https://example.com', 'Example');
    expect(calls('bookmarks_add')).toHaveLength(0);
    expect(target).toMatchObject({ created: false, bookmark: { id: 'old' } });
  });

  it('remove deletes the bookmark, closes the popover and un-stars the URL', async () => {
    invoke.mockImplementation(async (c: string) => {
      if (c === 'bookmarks_by_url') return [bm({ id: 'old' })];
      if (c === 'bookmarks_delete') return ['old'];
      if (c === 'bookmarks_tree') return roots();
      return null;
    });
    const target = (await store.starPage('panel-1', 'https://example.com/', 'Example'))!;
    await store.removeStarredBookmark(target, 'https://example.com/');
    expect(calls('bookmarks_delete')[0][1]).toEqual({ id: 'old' });
    expect(store.starPopover()).toBeNull();
    expect(store.bookmarkedState('https://example.com/')).toBe(false);
  });
});
