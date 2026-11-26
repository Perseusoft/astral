/**
 * Helpers for the local history suggestions (#132). Pure, so they are tested
 * without a DOM.
 */

/** The https/http URL a typed address stands for, or null when the text is a search. */
export function typedAddress(input: string): string | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  if (/^https?:\/\/\S+$/i.test(raw)) return raw;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/i.test(raw)) return `https://${raw}`;
  return null;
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
