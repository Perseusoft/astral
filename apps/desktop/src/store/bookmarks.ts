/**
 * Bookmarks (#35) — the frontend's copy of the local bookmark store.
 *
 * Rust owns the data (`src-tauri/src/bookmarks/`, one SQLite file). This
 * module keeps three things the UI reads reactively:
 *
 *  - **The tree** (`bookmarksTree`): `[Bookmarks bar, Other bookmarks]`, live
 *    rows only. Re-read on every `bookmarks:changed`, and after every write
 *    made from here (the event covers writes from elsewhere; the local refresh
 *    keeps web mode and tests honest). Concurrent reloads are coalesced.
 *  - **"Is this URL bookmarked?"** per URL, for the ☆/★ in each address bar.
 *    Asked through `bookmarks_is_bookmarked` because only Rust knows the
 *    normalized key (scheme/host case, default port, fragment, trailing
 *    slash…); re-implementing it here would drift. Cached per raw URL. On
 *    `bookmarks:changed` every entry goes **stale**, not away: the star keeps
 *    its last answer until the fresh one lands, so it does not blink.
 *  - **The star popover** target (`starPopover`): which panel's popover is
 *    open and for which bookmark. One at a time.
 */

import { createSignal } from 'solid-js';

import {
  BOOKMARKS_BAR_ID,
  BOOKMARKS_CHANGED_EVENT,
  bookmarksAdd,
  bookmarksByUrl,
  bookmarksDelete,
  bookmarksExportHtml,
  bookmarksImportHtml,
  bookmarksImportSource,
  bookmarksIsBookmarked,
  bookmarksMove,
  bookmarksSearch,
  bookmarksTree,
  bookmarksUpdate,
  type Bookmark,
  type BookmarkNode,
  type BookmarkPatch,
  type BookmarksChangedEvent,
  type ImportReport,
  type NewBookmark,
} from '../lib/commands';
import { parseBookmarkError, type BookmarkError } from '../lib/bookmarks';
import { isTauri } from '../lib/platform';

/* ── Tree ──────────────────────────────────────────────────────────────── */

const [tree, setTree] = createSignal<BookmarkNode[]>([]);
const [treeLoaded, setTreeLoaded] = createSignal(false);
const [treeError, setTreeError] = createSignal<BookmarkError | null>(null);

/** `[Bookmarks bar, Other bookmarks]`. Reactive. Empty until the first load. */
export const bookmarksTreeView = tree;
/** True once a load finished (successfully or not). */
export const bookmarksTreeLoaded = treeLoaded;
/** The last load's error, or `null`. */
export const bookmarksTreeError = treeError;

let reloading: Promise<void> | null = null;
let reloadAgain = false;

async function loadTreeOnce(): Promise<void> {
  try {
    const next = await bookmarksTree();
    setTree(Array.isArray(next) ? next : []);
    setTreeError(null);
  } catch (error) {
    setTreeError(parseBookmarkError(error));
  } finally {
    setTreeLoaded(true);
  }
}

/**
 * Re-read the tree. A call while a read is in flight schedules exactly one
 * more read after it (the in-flight one may predate the change).
 */
export function refreshBookmarksTree(): Promise<void> {
  if (reloading) {
    reloadAgain = true;
    return reloading;
  }
  reloading = (async () => {
    try {
      do {
        reloadAgain = false;
        await loadTreeOnce();
      } while (reloadAgain);
    } finally {
      reloading = null;
    }
  })();
  return reloading;
}

/* ── "Is this URL bookmarked?" ─────────────────────────────────────────── */

interface CheckEntry {
  value: boolean;
  fresh: boolean;
}

const [checks, setChecks] = createSignal<ReadonlyMap<string, CheckEntry>>(new Map());
const inFlight = new Map<string, Promise<boolean>>();
/** Bumped on invalidation; an answer that started before it is not trusted as fresh. */
let generation = 0;

function setCheck(url: string, value: boolean, fresh: boolean): void {
  setChecks((prev) => {
    const cur = prev.get(url);
    if (cur && cur.value === value && cur.fresh === fresh) return prev;
    const next = new Map(prev);
    next.set(url, { value, fresh });
    return next;
  });
}

/** The last known answer for `url` (possibly stale), or `undefined` if never asked. Reactive. */
export function bookmarkedState(url: string): boolean | undefined {
  return checks().get(url)?.value;
}

/** Whether `url` has no fresh answer. Reactive — re-runs after an invalidation. */
export function needsBookmarkCheck(url: string): boolean {
  return !checks().get(url)?.fresh;
}

/** Ask Rust (once per URL at a time) and cache the answer. A failure reads as "not bookmarked". */
export function ensureBookmarkChecked(url: string): Promise<boolean> {
  const entry = checks().get(url);
  if (entry?.fresh) return Promise.resolve(entry.value);
  const running = inFlight.get(url);
  if (running) return running;
  const startedAt = generation;
  const ask = async (): Promise<boolean> => {
    try {
      return (await bookmarksIsBookmarked(url)) === true;
    } catch {
      return false;
    }
  };
  const p: Promise<boolean> = ask().then((value) => {
    if (inFlight.get(url) === p) inFlight.delete(url);
    // Changed while asking: keep the answer as a hint, ask again later.
    setCheck(url, value, startedAt === generation);
    return value;
  });
  inFlight.set(url, p);
  return p;
}

/** Mark every cached answer stale (they are re-asked by whoever reads them). */
export function invalidateBookmarkChecks(): void {
  generation += 1;
  inFlight.clear();
  setChecks((prev) => {
    if (prev.size === 0) return prev;
    const next = new Map<string, CheckEntry>();
    for (const [k, v] of prev) next.set(k, { value: v.value, fresh: false });
    return next;
  });
}

/* ── Changes ───────────────────────────────────────────────────────────── */

/** What `bookmarks:changed` does; also run after every local write. */
export function applyBookmarksChanged(_event?: BookmarksChangedEvent): Promise<void> {
  invalidateBookmarkChecks();
  return refreshBookmarksTree();
}

/**
 * Load the tree once and follow `bookmarks:changed`. Installed by `App`.
 * Returns a disposer.
 */
export function installBookmarksBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  let disposed = false;
  let stop: (() => void) | null = null;
  void refreshBookmarksTree();
  if (isTauri()) {
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const unlisten = await listen<BookmarksChangedEvent>(BOOKMARKS_CHANGED_EVENT, (e) => {
          void applyBookmarksChanged(e.payload);
        });
        if (disposed) unlisten();
        else stop = unlisten;
      } catch (error) {
        console.warn('[bookmarks] change listener unavailable:', error);
      }
    })();
  }
  return () => {
    disposed = true;
    stop?.();
    stop = null;
  };
}

/* ── Writes ────────────────────────────────────────────────────────────── */

/**
 * Run a write, then refresh. Rejects with a decoded `BookmarkError` so callers
 * can `catch (e: BookmarkError)` without parsing.
 */
async function write<T>(run: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await run();
  } catch (error) {
    throw parseBookmarkError(error);
  }
  void applyBookmarksChanged();
  return result;
}

export const addBookmark = (input: NewBookmark): Promise<Bookmark> => write(() => bookmarksAdd(input));

export const createBookmarkFolder = (title: string, parentId: string): Promise<Bookmark> =>
  write(() => bookmarksAdd({ kind: 'folder', title, parentId }));

export const updateBookmark = (id: string, patch: BookmarkPatch): Promise<Bookmark> =>
  write(() => bookmarksUpdate(id, patch));

export const moveBookmark = (id: string, parentId: string, index?: number): Promise<Bookmark> =>
  write(() => bookmarksMove(id, parentId, index));

export const deleteBookmark = (id: string): Promise<string[]> => write(() => bookmarksDelete(id));

export const importBookmarksFromSource = (sourceId: string): Promise<ImportReport> =>
  write(() => bookmarksImportSource(sourceId));

export const importBookmarksFromHtml = (path: string): Promise<ImportReport> => write(() => bookmarksImportHtml(path));

/** Not a write to the store, so no refresh; errors decoded like the rest. */
export async function exportBookmarksHtml(path: string): Promise<number> {
  try {
    return await bookmarksExportHtml(path);
  } catch (error) {
    throw parseBookmarkError(error);
  }
}

/** Search (title/URL, every word, accent-insensitive). Errors decoded. */
export async function searchBookmarks(query: string, limit?: number): Promise<Bookmark[]> {
  try {
    const hits = await bookmarksSearch(query, limit);
    return Array.isArray(hits) ? hits : [];
  } catch (error) {
    throw parseBookmarkError(error);
  }
}

/* ── The star ──────────────────────────────────────────────────────────── */

export interface StarPopoverTarget {
  panelId: string;
  /** The bookmark being edited, as Rust returned it when the popover opened. */
  bookmark: Bookmark;
  /** True when this popover's open just created it ("Bookmark added"). */
  created: boolean;
}

const [starPopover, setStarPopover] = createSignal<StarPopoverTarget | null>(null);

/** The open star popover, or `null`. Reactive. */
export { starPopover };

export function closeStarPopover(): void {
  setStarPopover(null);
}

/**
 * The ☆/★ action for one browser panel, shared by the button and Cmd+D:
 *
 *  - not bookmarked → add it to the Bookmarks bar, then open the popover to
 *    rename / move / remove it (Chrome's flow);
 *  - already bookmarked → open the popover on the existing bookmark.
 *
 * Resolves with the popover target, or `null` when nothing happened (no URL,
 * or a URL Rust would refuse). Rejects with a `BookmarkError` on a failed add.
 */
export async function starPage(panelId: string, url: string, title: string): Promise<StarPopoverTarget | null> {
  const existing = await bookmarksByUrl(url).catch(() => [] as Bookmark[]);
  const first = Array.isArray(existing) ? existing[0] : undefined;
  if (first) {
    setCheck(url, true, true);
    const target = { panelId, bookmark: first, created: false };
    setStarPopover(target);
    return target;
  }
  const added = await addBookmark({ title: title.trim() || url, url, parentId: BOOKMARKS_BAR_ID });
  // The add proved it (the write already marked older answers stale): light
  // the star now rather than after a round trip.
  setCheck(url, true, true);
  const target = { panelId, bookmark: added, created: true };
  setStarPopover(target);
  return target;
}

/** Remove the bookmark the popover is showing and close it. */
export async function removeStarredBookmark(target: StarPopoverTarget, url: string | null): Promise<void> {
  await deleteBookmark(target.bookmark.id);
  if (url) setCheck(url, false, false);
  setStarPopover(null);
}

/* ── The import/export dialog ──────────────────────────────────────────── */

const [importDialogOpen, setImportDialogOpen] = createSignal(false);

/** Whether the Import/Export dialog is open. Reactive. */
export { importDialogOpen };

export function openBookmarksImportDialog(): void {
  setImportDialogOpen(true);
}

export function closeBookmarksImportDialog(): void {
  setImportDialogOpen(false);
}

/* ── Tests ─────────────────────────────────────────────────────────────── */

/** Cold start, for tests. */
export function resetBookmarksForTests(): void {
  setTree([]);
  setTreeLoaded(false);
  setTreeError(null);
  setChecks(new Map());
  inFlight.clear();
  generation = 0;
  reloading = null;
  reloadAgain = false;
  setStarPopover(null);
  setImportDialogOpen(false);
}
