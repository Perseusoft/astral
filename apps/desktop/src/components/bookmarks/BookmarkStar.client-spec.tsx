// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The ☆/★ in a browser panel's address bar and its popover, rendered for real.
 *
 * Pins: the star reflects `bookmarks_is_bookmarked`; ☆ adds the page to the
 * Bookmarks bar and opens the popover; the popover renames and moves on Done,
 * removes on Remove, and closes without saving on Escape; ★ opens it on the
 * existing bookmark; and the popover is a fixed `role="dialog"` the
 * native-occlusion watcher tracks (so the page's webview hides under it).
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { BookmarkStar, isBookmarkShortcut } = await import('./BookmarkStar');
const store = await import('../../store/bookmarks');
const { nativeOcclusion, watchNativeOccluders } = await import('../../store/native-occlusion');
const { BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID } = await import('../../lib/commands');
import type { Bookmark, BookmarkNode } from '../../lib/commands';

const URL_ = 'https://example.com/';
const RECT = { x: 10, y: 10, left: 10, top: 10, right: 310, bottom: 210, width: 300, height: 200 };

function bm(over: Partial<Bookmark> = {}): Bookmark {
  return {
    id: 'b1',
    parentId: BOOKMARKS_BAR_ID,
    kind: 'bookmark',
    title: 'example.com',
    url: URL_,
    position: 1,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    source: 'astral',
    faviconUrl: null,
    ...over,
  };
}
const folder = (id: string, title: string, parentId: string | null, children: BookmarkNode[] = []): BookmarkNode => ({
  ...bm({ id, title, parentId, kind: 'folder', url: null }),
  children,
});

/** A minimal Rust: one optional bookmark for URL_, and a "Work" folder. */
let saved: Bookmark | null = null;
function backend(cmd: string, args: Record<string, unknown> = {}): unknown {
  switch (cmd) {
    case 'bookmarks_is_bookmarked':
      return saved !== null;
    case 'bookmarks_by_url':
      return saved ? [saved] : [];
    case 'bookmarks_add': {
      const input = args.input as { title: string; url: string; parentId: string };
      saved = bm({ id: 'new', title: input.title, url: input.url, parentId: input.parentId });
      return saved;
    }
    case 'bookmarks_update': {
      saved = { ...saved!, ...(args.patch as object) };
      return saved;
    }
    case 'bookmarks_move':
      saved = { ...saved!, parentId: args.parentId as string };
      return saved;
    case 'bookmarks_delete':
      saved = null;
      return [args.id];
    case 'bookmarks_tree':
      return [folder(BOOKMARKS_BAR_ID, 'Bookmarks bar', null, [folder('work', 'Work', BOOKMARKS_BAR_ID)]), folder(OTHER_BOOKMARKS_ID, 'Other bookmarks', null)];
    default:
      return null;
  }
}

let dispose: (() => void) | undefined;
let stopWatch: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const star = () => host.querySelector<HTMLButtonElement>('[data-bookmark-star]')!;
const popover = () => document.querySelector<HTMLElement>('[data-bookmark-popover]');

beforeEach(() => {
  saved = null;
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => backend(cmd, args));
  store.resetBookmarksForTests();
  nativeOcclusion.resetForTests();
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...RECT, toJSON: () => RECT } as unknown as DOMRect;
  };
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
  stopWatch?.();
  stopWatch = undefined;
  host.remove();
  globalThis.requestAnimationFrame = originalRaf;
});

async function mount(): Promise<void> {
  await store.refreshBookmarksTree();
  dispose = render(() => <BookmarkStar panelId="p1" url={URL_} />, host);
  await settle();
}

describe('the star', () => {
  it('is ☆ for a page that is not bookmarked, ★ for one that is', async () => {
    await mount();
    expect(calls('bookmarks_is_bookmarked')[0][1]).toEqual({ url: URL_ });
    expect(star().dataset.bookmarked).toBe('false');
    expect(star().getAttribute('aria-pressed')).toBe('false');
    dispose?.();
    host.innerHTML = '';
    store.resetBookmarksForTests();
    saved = bm();
    await mount();
    expect(star().dataset.bookmarked).toBe('true');
  });

  it('☆ adds the page to the Bookmarks bar and opens the popover', async () => {
    await mount();
    star().click();
    await settle();
    expect(calls('bookmarks_add')[0][1]).toEqual({ input: { title: URL_, url: URL_, parentId: BOOKMARKS_BAR_ID } });
    expect(star().dataset.bookmarked).toBe('true');
    const box = popover()!;
    expect(box).not.toBeNull();
    expect(box.getAttribute('role')).toBe('dialog');
    expect(box.textContent).toContain('Bookmark added');
    expect(box.querySelector<HTMLSelectElement>('[data-bookmark-folder-select]')!.value).toBe(BOOKMARKS_BAR_ID);
  });

  it('Done saves a new name and folder', async () => {
    await mount();
    star().click();
    await settle();
    const name = popover()!.querySelector<HTMLInputElement>('[data-bookmark-popover-name]')!;
    name.value = 'Example site';
    name.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const select = popover()!.querySelector<HTMLSelectElement>('[data-bookmark-folder-select]')!;
    select.value = 'work';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    popover()!.querySelector<HTMLButtonElement>('[data-bookmark-popover-done]')!.click();
    await settle();
    expect(calls('bookmarks_update')[0][1]).toEqual({ id: 'new', patch: { title: 'Example site' } });
    expect(calls('bookmarks_move')[0][1]).toEqual({ id: 'new', parentId: 'work' });
    expect(popover()).toBeNull();
  });

  it('Remove deletes the bookmark and the star goes back to ☆', async () => {
    await mount();
    star().click();
    await settle();
    popover()!.querySelector<HTMLButtonElement>('[data-bookmark-popover-remove]')!.click();
    await settle();
    expect(calls('bookmarks_delete')[0][1]).toEqual({ id: 'new' });
    expect(popover()).toBeNull();
    expect(star().dataset.bookmarked).toBe('false');
  });

  it('Escape closes without saving', async () => {
    await mount();
    star().click();
    await settle();
    const name = popover()!.querySelector<HTMLInputElement>('[data-bookmark-popover-name]')!;
    name.value = 'Changed';
    name.dispatchEvent(new InputEvent('input', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(popover()).toBeNull();
    expect(calls('bookmarks_update')).toHaveLength(0);
  });

  it('★ opens the popover on the existing bookmark without adding one', async () => {
    saved = bm({ id: 'old', title: 'Saved before' });
    await mount();
    star().click();
    await settle();
    expect(calls('bookmarks_add')).toHaveLength(0);
    expect(popover()!.textContent).toContain('Edit bookmark');
    expect(popover()!.querySelector<HTMLInputElement>('[data-bookmark-popover-name]')!.value).toBe('Saved before');
    // Clicking the star again closes it.
    star().click();
    await settle();
    expect(popover()).toBeNull();
  });

  it('is tracked by the native-occlusion watcher while open', async () => {
    stopWatch = watchNativeOccluders(document.body);
    await mount();
    expect(nativeOcclusion.popupRects()).toHaveLength(0);
    star().click();
    await settle();
    expect(nativeOcclusion.popupRects()).toHaveLength(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(nativeOcclusion.popupRects()).toHaveLength(0);
  });

  it('is disabled for a URL Rust would not keep', async () => {
    await store.refreshBookmarksTree();
    dispose = render(() => <BookmarkStar panelId="p1" url="about:blank" />, host);
    await settle();
    expect(star().disabled).toBe(true);
    expect(calls('bookmarks_is_bookmarked')).toHaveLength(0);
  });
});

describe('the shortcut', () => {
  it('is Cmd/Ctrl+D without Shift or Alt', () => {
    const k = (over: Partial<KeyboardEvent>) => ({ key: 'd', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...over });
    expect(isBookmarkShortcut(k({ metaKey: true }))).toBe(true);
    expect(isBookmarkShortcut(k({ ctrlKey: true, key: 'D' }))).toBe(true);
    expect(isBookmarkShortcut(k({}))).toBe(false);
    expect(isBookmarkShortcut(k({ metaKey: true, shiftKey: true }))).toBe(false);
  });
});
