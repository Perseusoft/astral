import { invoke } from '@tauri-apps/api/core';
import { sanitizeArticleHtml } from './article-html';

/**
 * The reader view of a browser tab (#119). The page side is
 * `apps/desktop/reader/entry.js` (Mozilla's Readability, run in the isolated
 * world); the command is `browser_tab_reader` (`src-tauri/src/commands/reader.rs`).
 * Everything the page returns is untrusted: `readerHtml` is the only way the
 * view turns it into markup.
 */

/** Mirrors the `article` object `entry.js` returns (camelCase). */
export interface ReaderArticle {
  url: string;
  title: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  excerpt: string | null;
  /** The article's full text length in chars; `text` may be shorter. */
  length: number;
  truncated: boolean;
  text: string;
  /** Readability's markup, unsanitised. Empty when it was too large to carry. */
  html?: string;
  htmlTruncated?: boolean;
}

/** Cheap check before asking the page anything: only web pages have articles. */
export function isReaderCandidateUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Does the tab look like an article? Any failure is "no". */
export async function readerDetect(tabId: string): Promise<boolean> {
  try {
    const r = await invoke<{ readerable?: boolean } | null>('browser_tab_reader', { tabId, mode: 'detect' });
    return r?.readerable === true;
  } catch {
    return false;
  }
}

/** The tab's article, or `null` when it has none. Throws the command's error. */
export async function readerExtract(tabId: string): Promise<ReaderArticle | null> {
  const r = await invoke<{ article?: ReaderArticle | null } | null>('browser_tab_reader', { tabId, mode: 'extract' });
  const a = r?.article;
  if (!a || typeof a.text !== 'string' || a.text.length === 0) return null;
  return a;
}

/**
 * Markup for the view: the sanitised HTML (no scripts, handlers, iframes,
 * forms, styles), or, when Readability's HTML is missing, the plain text as
 * escaped paragraphs.
 */
export function readerHtml(article: Pick<ReaderArticle, 'html' | 'text'>): string {
  if (article.html) return sanitizeArticleHtml(article.html);
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return article.text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Where a click on a link in the view goes: an http(s) URL, or `null` (swallowed). */
export function readerLinkTarget(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    const u = new URL(href);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
