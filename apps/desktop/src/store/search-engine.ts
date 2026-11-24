import { createSignal } from 'solid-js';
import { language } from './language';
import {
  DEFAULT_SEARCH_ENGINE,
  buildSearchUrl,
  resolveSearchEngine,
  searchHomeUrl,
  type SearchEngineId,
} from '../lib/search-engines';

/**
 * Which engine the address bar searches with, and whether it may ask that
 * engine for suggestions while the user types (#120).
 *
 * Both are device preferences in localStorage. Suggestions are OFF by default:
 * turning them on sends half-typed text to the chosen engine (from Rust, no
 * cookies), so it is the user's decision. Private tabs never ask, enforced in
 * Rust (`commands/search_suggest.rs`) and again in the address bar.
 */

const LS_ENGINE = 'astral:search-engine';
const LS_SUGGEST = 'astral:search-suggestions';

function readEngine(): SearchEngineId {
  try {
    return resolveSearchEngine(localStorage.getItem(LS_ENGINE));
  } catch {
    return DEFAULT_SEARCH_ENGINE;
  }
}

function readSuggest(): boolean {
  try {
    return localStorage.getItem(LS_SUGGEST) === 'on';
  } catch {
    return false;
  }
}

const [searchEngine, setSearchEngineSignal] = createSignal<SearchEngineId>(readEngine());
const [searchSuggestions, setSearchSuggestionsSignal] = createSignal<boolean>(readSuggest());

export function setSearchEngine(value: string): void {
  const next = resolveSearchEngine(value);
  setSearchEngineSignal(next);
  try {
    localStorage.setItem(LS_ENGINE, next);
  } catch {}
}

export function setSearchSuggestions(on: boolean): void {
  setSearchSuggestionsSignal(on);
  try {
    localStorage.setItem(LS_SUGGEST, on ? 'on' : 'off');
  } catch {}
}

/** The results page for `query` on the chosen engine, in the UI language. */
export function searchUrlFor(query: string): string {
  return buildSearchUrl(searchEngine(), query, language());
}

/** The chosen engine's front page. */
export function searchHome(): string {
  return searchHomeUrl(searchEngine(), language());
}

export { searchEngine, searchSuggestions };
