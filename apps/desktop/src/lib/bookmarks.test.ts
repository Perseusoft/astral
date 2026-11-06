import { describe, expect, it } from 'vitest';

import { BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID, type BookmarkNode, type ImportSource } from './commands';
import {
  countBookmarks,
  displayHost,
  exportFileName,
  faviconSrc,
  findNode,
  folderOptions,
  isBookmarkableUrl,
  parseBookmarkError,
  rootTitleKey,
  sortImportSources,
  subtreeIds,
} from './bookmarks';

let seq = 0;
function node(over: Partial<BookmarkNode>): BookmarkNode {
  seq += 1;
  return {
    id: `id-${seq}`,
    parentId: null,
    kind: 'bookmark',
    title: `t${seq}`,
    url: 'https://example.com/',
    position: seq,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    source: 'astral',
    faviconUrl: null,
    children: [],
    ...over,
  };
}

function sampleTree(): BookmarkNode[] {
  const inner = node({ id: 'inner', kind: 'folder', url: null, title: 'Inner', parentId: 'work', position: 2, children: [node({ parentId: 'inner' })] });
  const work = node({
    id: 'work',
    kind: 'folder',
    url: null,
    title: 'Work',
    parentId: BOOKMARKS_BAR_ID,
    position: 1,
    children: [node({ parentId: 'work', position: 1 }), inner],
  });
  return [
    node({ id: BOOKMARKS_BAR_ID, kind: 'folder', url: null, title: 'Bookmarks bar', children: [node({ parentId: BOOKMARKS_BAR_ID, position: 0 }), work] }),
    node({ id: OTHER_BOOKMARKS_ID, kind: 'folder', url: null, title: 'Other bookmarks', children: [] }),
  ];
}

describe('parseBookmarkError', () => {
  it('decodes the JSON string Rust rejects with', () => {
    expect(parseBookmarkError(JSON.stringify({ error: 'needs_full_disk_access', message: 'EPERM' }))).toEqual({
      code: 'needs_full_disk_access',
      message: 'EPERM',
    });
  });

  it('falls back to unknown for anything else, keeping the text', () => {
    expect(parseBookmarkError('boom')).toEqual({ code: 'unknown', message: 'boom' });
    expect(parseBookmarkError(JSON.stringify({ error: 'nope', message: 'x' })).code).toBe('unknown');
    expect(parseBookmarkError(new Error('ipc down'))).toEqual({ code: 'unknown', message: 'ipc down' });
    expect(parseBookmarkError(undefined)).toEqual({ code: 'unknown', message: '' });
  });
});

describe('tree helpers', () => {
  it('lists every folder depth-first with its depth, roots first', () => {
    expect(folderOptions(sampleTree()).map((f) => [f.id, f.depth])).toEqual([
      [BOOKMARKS_BAR_ID, 0],
      ['work', 1],
      ['inner', 2],
      [OTHER_BOOKMARKS_ID, 0],
    ]);
  });

  it('finds nodes, subtrees and counts bookmarks only', () => {
    const tree = sampleTree();
    expect(findNode(tree, 'inner')?.title).toBe('Inner');
    expect(findNode(tree, 'missing')).toBeNull();
    expect([...subtreeIds(tree, 'work')]).toContain('inner');
    expect(subtreeIds(tree, 'work').has(BOOKMARKS_BAR_ID)).toBe(false);
    expect(countBookmarks(tree)).toBe(3);
  });

  it('names the roots through i18n keys', () => {
    expect(rootTitleKey(BOOKMARKS_BAR_ID)).toBe('bookmarks.root.bar');
    expect(rootTitleKey(OTHER_BOOKMARKS_ID)).toBe('bookmarks.root.other');
    expect(rootTitleKey('work')).toBeNull();
  });
});

describe('small helpers', () => {
  it('draws only http(s) favicons', () => {
    expect(faviconSrc('https://a.com/f.ico')).toBe('https://a.com/f.ico');
    expect(faviconSrc('data:image/png;base64,xx')).toBeNull();
    expect(faviconSrc(null)).toBeNull();
  });

  it('accepts the schemes Rust keeps', () => {
    expect(isBookmarkableUrl('https://a.com')).toBe(true);
    expect(isBookmarkableUrl('file:///x.html')).toBe(true);
    expect(isBookmarkableUrl('javascript:alert(1)')).toBe(false);
    expect(isBookmarkableUrl('')).toBe(false);
    expect(isBookmarkableUrl(null)).toBe(false);
  });

  it('shows hosts without www', () => {
    expect(displayHost('https://www.example.com/a')).toBe('example.com');
    expect(displayHost('not a url')).toBe('not a url');
  });

  it('puts importable sources first, then by label', () => {
    const s = (id: string, label: string, available: boolean): ImportSource => ({
      id,
      browser: 'chrome',
      profile: null,
      label,
      countEstimate: null,
      available,
    });
    expect(sortImportSources([s('a', 'Safari', false), s('b', 'Firefox', true), s('c', 'Brave', true)]).map((x) => x.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
  });

  it('names the export file by date', () => {
    expect(exportFileName(new Date(2026, 10, 6))).toBe('astral-bookmarks-2026-11-06.html');
  });
});
