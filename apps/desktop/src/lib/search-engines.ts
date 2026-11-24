/**
 * The web search engines the address bar can use (#120).
 *
 * Plain URL templates: `{q}` is the url-encoded search text and `{lang}` the
 * UI language (Wikipedia only). Nothing else is appended, so no partner,
 * affiliate or tracking parameter is ever added to what the user searches.
 * Engines are shown by name, as text; there are no logos.
 */

export const SEARCH_ENGINE_IDS = ['duckduckgo', 'google', 'wikipedia', 'ecosia', 'qwant', 'bing', 'youtube', 'mdn'] as const;
export type SearchEngineId = (typeof SEARCH_ENGINE_IDS)[number];

/** The engine used until the user picks one. Change this one line to switch the default. */
export const DEFAULT_SEARCH_ENGINE: SearchEngineId = 'duckduckgo';

export interface SearchEngine {
  id: SearchEngineId;
  name: string;
  /** `{q}` and, for Wikipedia, `{lang}`. */
  template: string;
  /** Where an empty address goes. */
  home: string;
  /** Whether Rust has a suggestion endpoint for it (`search_suggest`). */
  suggestions: boolean;
}

export const SEARCH_ENGINES: Readonly<Record<SearchEngineId, SearchEngine>> = {
  duckduckgo: { id: 'duckduckgo', name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={q}', home: 'https://duckduckgo.com/', suggestions: true },
  google: { id: 'google', name: 'Google', template: 'https://www.google.com/search?q={q}', home: 'https://www.google.com/', suggestions: false },
  wikipedia: { id: 'wikipedia', name: 'Wikipedia', template: 'https://{lang}.wikipedia.org/wiki/Special:Search?search={q}', home: 'https://{lang}.wikipedia.org/', suggestions: true },
  ecosia: { id: 'ecosia', name: 'Ecosia', template: 'https://www.ecosia.org/search?q={q}', home: 'https://www.ecosia.org/', suggestions: false },
  qwant: { id: 'qwant', name: 'Qwant', template: 'https://www.qwant.com/?q={q}', home: 'https://www.qwant.com/', suggestions: false },
  bing: { id: 'bing', name: 'Bing', template: 'https://www.bing.com/search?q={q}', home: 'https://www.bing.com/', suggestions: false },
  youtube: { id: 'youtube', name: 'YouTube', template: 'https://www.youtube.com/results?search_query={q}', home: 'https://www.youtube.com/', suggestions: false },
  mdn: { id: 'mdn', name: 'MDN', template: 'https://developer.mozilla.org/search?q={q}', home: 'https://developer.mozilla.org/', suggestions: false },
};

/** A stored value to an engine id; anything unknown is the default. */
export function resolveSearchEngine(raw: unknown): SearchEngineId {
  return typeof raw === 'string' && (SEARCH_ENGINE_IDS as readonly string[]).includes(raw)
    ? (raw as SearchEngineId)
    : DEFAULT_SEARCH_ENGINE;
}

/** `{lang}` is placed in a host name: a short lowercase code or `en`. */
function wikiLang(lang: string): string {
  return /^[a-z]{2,3}$/.test(lang) ? lang : 'en';
}

function fill(template: string, q: string, lang: string): string {
  return template.replace('{lang}', wikiLang(lang)).replace('{q}', encodeURIComponent(q));
}

/** The results page of `engine` for the text `query`. */
export function buildSearchUrl(engine: SearchEngineId, query: string, lang = 'en'): string {
  return fill(SEARCH_ENGINES[engine].template, query.trim(), lang);
}

/** The engine's front page, for an empty address. */
export function searchHomeUrl(engine: SearchEngineId, lang = 'en'): string {
  return fill(SEARCH_ENGINES[engine].home, '', lang);
}
