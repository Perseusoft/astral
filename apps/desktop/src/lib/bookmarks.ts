/**
 * Pure helpers for the bookmarks UI (#35): error decoding, tree walking and
 * labels. No Solid, no IPC — `store/bookmarks.ts` and the components use them,
 * and they are tested on their own.
 */

import {
  BOOKMARKS_BAR_ID,
  OTHER_BOOKMARKS_ID,
  type BookmarkErrorCode,
  type BookmarkNode,
  type ImportSource,
} from './commands';

/** A decoded rejection from any `bookmarks_*` command. */
export interface BookmarkError {
  /** `'unknown'` when the rejection was not the JSON Rust sends (IPC failure, web mode). */
  code: BookmarkErrorCode | 'unknown';
  message: string;
}

const CODES: ReadonlySet<string> = new Set<BookmarkErrorCode>([
  'forbidden',
  'not_found',
  'invalid_input',
  'root_immutable',
  'not_a_folder',
  'invalid_move',
  'unknown_source',
  'needs_full_disk_access',
  'source_unreadable',
  'parse_error',
  'io',
  'storage',
]);

/**
 * Rust rejects with a JSON string `{"error": code, "message": string}`.
 * Anything else (an Error, a plain string, a malformed payload) becomes
 * `unknown` with whatever text there was, so the UI always has something to say.
 */
export function parseBookmarkError(raw: unknown): BookmarkError {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const { error, message } = parsed as { error?: unknown; message?: unknown };
        if (typeof error === 'string' && CODES.has(error)) {
          return { code: error as BookmarkErrorCode, message: typeof message === 'string' ? message : '' };
        }
      }
    } catch {
      /* not JSON: fall through */
    }
    return { code: 'unknown', message: raw };
  }
  if (raw instanceof Error) return { code: 'unknown', message: raw.message };
  return { code: 'unknown', message: raw === undefined || raw === null ? '' : String(raw) };
}

/** The i18n key that explains an error code to the user. */
export function bookmarkErrorKey(code: BookmarkError['code']): string {
  return `bookmarks.error.${code}`;
}

export function isRootId(id: string): boolean {
  return id === BOOKMARKS_BAR_ID || id === OTHER_BOOKMARKS_ID;
}

/** i18n key for a root's title (Rust's titles are English constants). */
export function rootTitleKey(id: string): string | null {
  if (id === BOOKMARKS_BAR_ID) return 'bookmarks.root.bar';
  if (id === OTHER_BOOKMARKS_ID) return 'bookmarks.root.other';
  return null;
}

/** A folder the popover and the "Move to" menu can offer. */
export interface FolderOption {
  id: string;
  title: string;
  /** 0 for the roots. */
  depth: number;
}

/** Every folder, depth-first in display order, roots included. */
export function folderOptions(tree: readonly BookmarkNode[]): FolderOption[] {
  const out: FolderOption[] = [];
  const walk = (nodes: readonly BookmarkNode[], depth: number) => {
    for (const n of sortedChildren(nodes)) {
      if (n.kind !== 'folder') continue;
      out.push({ id: n.id, title: n.title, depth });
      walk(n.children ?? [], depth + 1);
    }
  };
  walk(tree, 0);
  return out;
}

/** Siblings in display order (Rust already sorts; this guards against drift). */
export function sortedChildren(nodes: readonly BookmarkNode[]): BookmarkNode[] {
  return [...nodes].sort((a, b) => a.position - b.position);
}

/** The node with that id, anywhere in the tree. */
export function findNode(tree: readonly BookmarkNode[], id: string): BookmarkNode | null {
  for (const n of tree) {
    if (n.id === id) return n;
    const hit = findNode(n.children ?? [], id);
    if (hit) return hit;
  }
  return null;
}

/** The ids of `id` and everything under it (a folder cannot move into these). */
export function subtreeIds(tree: readonly BookmarkNode[], id: string): Set<string> {
  const out = new Set<string>();
  const node = findNode(tree, id);
  const walk = (n: BookmarkNode) => {
    out.add(n.id);
    for (const c of n.children ?? []) walk(c);
  };
  if (node) walk(node);
  return out;
}

/** Bookmarks (not folders) under the roots. */
export function countBookmarks(tree: readonly BookmarkNode[]): number {
  let n = 0;
  const walk = (nodes: readonly BookmarkNode[]) => {
    for (const x of nodes) {
      if (x.kind === 'bookmark') n += 1;
      else walk(x.children ?? []);
    }
  };
  walk(tree);
  return n;
}

/** The host to show under a title, without `www.`; the raw text if it does not parse. */
export function displayHost(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Only `http(s)` favicons are drawn (Rust only stores those); anything else
 * falls back to the generic icon.
 */
export function faviconSrc(faviconUrl: string | null): string | null {
  if (!faviconUrl) return null;
  return /^https?:\/\//i.test(faviconUrl) ? faviconUrl : null;
}

/** Sources the user can import right now first, then by label. */
export function sortImportSources(sources: readonly ImportSource[]): ImportSource[] {
  return [...sources].sort((a, b) => Number(b.available) - Number(a.available) || a.label.localeCompare(b.label));
}

/** A default export filename: `astral-bookmarks-2026-11-06.html`. */
export function exportFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `astral-bookmarks-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.html`;
}

/** Whether a URL can be bookmarked at all (Rust keeps http, https, file, ftp). */
export function isBookmarkableUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return /^(https?|file|ftp):/i.test(url.trim());
}
