/**
 * Helpers for the local history suggestions (#132). Pure, so they are tested
 * without a DOM.
 */

import { historyNoteTyped, type TabProfile } from './commands';
import { normalizeUserUrl } from '../store/browser';
import { searchUrlFor } from '../store/search-engine';

/**
 * The URL a typed address navigates to, or null when the text is a search.
 * Derived from `normalizeUserUrl`, so the URL noted for ranking is the one the
 * bar opens (`localhost:4555` is a search there, hence null here too).
 */
export function typedAddress(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const url = normalizeUserUrl(raw);
  return url === searchUrlFor(raw) ? null : url;
}

/**
 * Tell the history that the user typed `input` by hand, when that is a
 * default-profile address. Private and project profiles are never noted.
 */
export function noteTypedAddress(input: string, profile: TabProfile | undefined): void {
  if (profile && profile.kind !== 'default') return;
  const typed = typedAddress(input);
  if (typed) void historyNoteTyped(typed).catch(() => {});
}

/** Host of a URL for a row without a title; the URL itself when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Split `text` around the first case-insensitive match of `query`, for bolding. */
export function splitMatch(text: string, query: string): [string, string, string] {
  const q = query.trim();
  if (!q) return [text, '', ''];
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return [text, '', ''];
  return [text.slice(0, i), text.slice(i, i + q.length), text.slice(i + q.length)];
}
