/**
 * Address-bar suggestions, shared by the topbar's "open URL" bar and each
 * browser panel's bar.
 *
 * Two kinds, one listbox. Local history and bookmarks (#132) come first: they
 * are asked on every keystroke (it is a local database), also for text that
 * looks like an address, and need no setting beyond "Save history". Then the
 * optional engine suggestions (#120): off unless the user turned them on,
 * debounced, never for text that looks like an address. Nothing of either is
 * asked in a private tab (the caller's `isPrivate`; Rust only filters what is
 * recorded, not what is asked).
 *
 * The field keeps focus (combobox pattern): Down/Up move the highlight across
 * both kinds, Enter on a highlighted entry opens it, Escape closes the list,
 * On focus or click the field shows recent and most visited pages (#155).
 * Shift+Delete (Shift+Backspace on a Mac laptop) on a history row removes it from the history. In a panel the
 * list is a strip in the panel's own layout, not a popup over the webview.
 */

import { type Accessor, type Component, For, Show, createSignal, onCleanup } from 'solid-js';
import { type HistorySuggestion, historyQuery, historyRecent, historyRemove, searchSuggest } from '../../lib/commands';
import { hostOf, splitMatch } from '../../lib/history-suggest';
import { SEARCH_ENGINES } from '../../lib/search-engines';
import { moveActive, worthSuggesting } from '../../lib/search-suggest-nav';
import { language } from '../../store/language';
import { searchEngine, searchSuggestions } from '../../store/search-engine';
import { t } from '../../i18n';

export const SUGGEST_DEBOUNCE_MS = 250;
export const HISTORY_ROWS = 6;
export const RECENT_ROWS = 8;
const RECENT_ASK = 10;

const sameUrl = (a: string, b: string) => a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '');

export interface SearchSuggestController {
  /** Engine suggestions (strings), shown after the history rows. */
  items: Accessor<string[]>;
  /** Local history and bookmark rows, shown first. */
  history: Accessor<HistorySuggestion[]>;
  /** The text the rows were asked for, to bold the match. */
  query: Accessor<string>;
  /** Highlighted entry across history then search; -1 for none. */
  active: Accessor<number>;
  /** Rows of both kinds. */
  count: Accessor<number>;
  /** True while the rows are the recent pages shown on focus, not a match for typed text. */
  recent: Accessor<boolean>;
  /** Call when the user focuses or clicks the field (never for a programmatic change). */
  onFocus(currentUrl: string): void;
  /** Call on every edit of the field. */
  onInput(text: string): void;
  /** Call from the field's keydown; true when the key was used. */
  onKeyDown(e: KeyboardEvent, pick: (text: string) => void, pickUrl?: (url: string) => void): boolean;
  /** Remove a history row from the history and from the list. */
  removeHistory(url: string): void;
  close(): void;
}

export interface SearchSuggestOptions {
  /** Ask the engine for suggestions too (default true). The topbar bar shows history only. */
  search?: boolean;
}

export function createSearchSuggest(
  tabId: string,
  isPrivate: () => boolean,
  options: SearchSuggestOptions = {},
): SearchSuggestController {
  const [items, setItems] = createSignal<string[]>([]);
  const [history, setHistory] = createSignal<HistorySuggestion[]>([]);
  const [query, setQuery] = createSignal('');
  const [active, setActive] = createSignal(-1);
  const [recent, setRecent] = createSignal(false);
  // The page URL the field showed on focus; typing it back keeps the recent rows.
  let recentFor: string | null = null;
  const count = () => history().length + items().length;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;
  let historySeq = 0;
  // URL of the highlighted history row when the last edit happened.
  let keepUrl: string | null = null;

  function close() {
    clearTimeout(timer);
    seq++;
    historySeq++;
    keepUrl = null;
    recentFor = null;
    setRecent(false);
    setItems([]);
    setHistory([]);
    setActive(-1);
  }
  onCleanup(close);

  function askHistory(text: string) {
    const mine = ++historySeq;
    if (isPrivate() || !text.trim()) {
      setHistory([]);
      return;
    }
    historyQuery(text.trim(), HISTORY_ROWS)
      .then((rows) => {
        // Stale (the user kept typing, or closed it) or the tab turned private.
        if (mine !== historySeq || isPrivate()) return;
        const next = Array.isArray(rows) ? rows.slice(0, HISTORY_ROWS) : [];
        // Keep the highlight when its row is still there (the reply of the
        // previous keystroke must not drop the user's selection).
        const at = keepUrl ? next.findIndex((r) => r.url === keepUrl) : -1;
        setHistory(next);
        setActive(at);
      })
      .catch(() => {
        // History is a convenience: a failure shows nothing.
        if (mine === historySeq) setHistory([]);
      });
  }

  function onFocus(currentUrl: string) {
    // Already showing rows (a click inside a focused field): leave them.
    if (count() > 0) return;
    clearTimeout(timer);
    seq++;
    const mine = ++historySeq;
    if (isPrivate()) return;
    historyRecent(RECENT_ASK)
      .then((rows) => {
        if (mine !== historySeq || isPrivate()) return;
        const next = (Array.isArray(rows) ? rows : []).filter((r) => !sameUrl(r.url, currentUrl)).slice(0, RECENT_ROWS);
        if (next.length === 0) return;
        recentFor = currentUrl;
        setQuery('');
        setRecent(true);
        setHistory(next);
        setActive(-1);
      })
      .catch(() => {
        // A convenience: a failure shows nothing.
      });
  }

  function onInput(text: string) {
    if (recent() && recentFor !== null && sameUrl(text, recentFor)) return;
    setRecent(false);
    recentFor = null;
    clearTimeout(timer);
    seq++;
    setItems([]);
    keepUrl = active() >= 0 && active() < history().length ? history()[active()].url : null;
    setActive(-1);
    setQuery(text);
    askHistory(text);
    if (options.search === false) return;
    if (isPrivate() || !searchSuggestions() || !SEARCH_ENGINES[searchEngine()].suggestions || !worthSuggesting(text)) return;
    const mine = seq;
    timer = setTimeout(async () => {
      try {
        const list = await searchSuggest(tabId, searchEngine(), language(), text.trim());
        // Stale (the user kept typing, or closed it) or turned off meanwhile.
        if (mine !== seq || isPrivate() || !searchSuggestions()) return;
        setItems(list.slice(0, 6));
      } catch {
        // Suggestions are a convenience: a failure shows nothing.
      }
    }, SUGGEST_DEBOUNCE_MS);
  }

  function removeHistory(url: string) {
    setHistory((rows) => rows.filter((r) => r.url !== url));
    setActive((a) => Math.min(a, count() - 1));
    void historyRemove(url).catch(() => {});
  }

  function onKeyDown(e: KeyboardEvent, pick: (text: string) => void, pickUrl: (url: string) => void = pick): boolean {
    const total = count();
    if (total === 0) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(moveActive(active(), e.key, total));
      return true;
    }
    const a = active();
    if (e.key === 'Enter' && a >= 0 && a < total) {
      e.preventDefault();
      const rows = history();
      if (a < rows.length) {
        const url = rows[a].url;
        close();
        pickUrl(url);
      } else {
        const text = items()[a - rows.length];
        close();
        pick(text);
      }
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && e.shiftKey && a >= 0 && a < history().length && history()[a].source === 'history') {
      e.preventDefault();
      removeHistory(history()[a].url);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return true;
    }
    return false;
  }

  return { items, history, query, active, count, recent, onFocus, onInput, onKeyDown, removeHistory, close };
}

const ClockIcon: Component = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
    <circle cx="12" cy="12" r="9" />
    <polyline points="12 7 12 12 15 14" />
  </svg>
);
const BookmarkIcon: Component = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
    <path d="M6 3h12v18l-6-4-6 4z" />
  </svg>
);

const Bold: Component<{ text: string; query: string }> = (props) => {
  const parts = () => splitMatch(props.text, props.query);
  return (
    <>
      {parts()[0]}
      <Show when={parts()[1]}>
        <strong style={{ 'font-weight': '700' }}>{parts()[1]}</strong>
      </Show>
      {parts()[2]}
    </>
  );
};

export const SearchSuggestList: Component<{
  id: string;
  controller: SearchSuggestController;
  onPick: (text: string) => void;
  /** Open a history or bookmark row's URL. Falls back to `onPick`. */
  onPickUrl?: (url: string) => void;
  /** `strip` sits in a panel's layout; `popup` floats under its (relatively positioned) parent. */
  variant?: 'strip' | 'popup';
}> = (props) => {
  const c = () => props.controller;
  const pickUrl = (url: string) => (props.onPickUrl ?? props.onPick)(url);
  return (
    <Show when={c().count() > 0}>
      <div
        id={props.id}
        role="listbox"
        aria-label={t('search.suggest.label')}
        data-search-suggest
        // The popup floats over native webviews: a hole in the live page where
        // the platform masks (#185). The strip sits in the panel's own layout.
        data-native-shell={props.variant === 'popup' ? '' : undefined}
        style={{
          display: 'flex',
          'flex-direction': 'column',
          background: 'var(--surface-1)',
          'border-bottom': props.variant === 'popup' ? 'none' : '1px solid var(--border-subtle)',
          'flex-shrink': '0',
          ...(props.variant === 'popup'
            ? {
                position: 'absolute',
                top: 'calc(100% + 6px)',
                left: '0',
                width: '360px',
                'max-width': '90vw',
                'z-index': '1000',
                border: '1px solid var(--border-subtle)',
                'border-radius': 'var(--radius-md, 8px)',
                'box-shadow': '0 8px 24px rgba(0, 0, 0, 0.25)',
                overflow: 'hidden',
              }
            : {}),
        }}
      >
        <Show when={c().recent()}>
          <div data-recent-header style={{ padding: '5px 10px 2px', 'font-size': '10px', 'font-weight': '600', 'text-transform': 'uppercase', 'letter-spacing': '0.04em', color: 'var(--text-muted)' }}>
            {t('search.suggest.recent')}
          </div>
        </Show>
        <For each={c().history()}>
          {(row, i) => (
            <div
              id={`${props.id}-${i()}`}
              role="option"
              data-history-row
              data-source={row.source}
              aria-selected={c().active() === i()}
              onMouseDown={(e) => {
                // Keep focus in the field.
                e.preventDefault();
                c().close();
                pickUrl(row.url);
              }}
              style={{
                display: 'flex',
                'align-items': 'center',
                gap: 'var(--space-2, 8px)',
                padding: '5px 10px',
                background: c().active() === i() ? 'var(--accent)' : 'transparent',
                color: c().active() === i() ? '#fff' : 'var(--text-primary)',
                'font-size': 'var(--font-caption)',
                cursor: 'pointer',
                'white-space': 'nowrap',
                overflow: 'hidden',
              }}
            >
              {row.source === 'bookmark' ? <BookmarkIcon /> : <ClockIcon />}
              <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'flex-shrink': '1', 'min-width': '0' }}>
                <Bold text={row.title || hostOf(row.url)} query={c().query()} />
              </span>
              <span
                style={{
                  overflow: 'hidden',
                  'text-overflow': 'ellipsis',
                  'min-width': '0',
                  flex: '1',
                  color: c().active() === i() ? 'rgba(255,255,255,0.8)' : 'var(--text-muted)',
                }}
              >
                <Bold text={row.url} query={c().query()} />
              </span>
            </div>
          )}
        </For>
        <Show when={c().items().length > 0}>
          <div role="group" aria-label={t('search.suggest.label')} style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px', padding: '4px 8px' }}>
            <For each={c().items()}>
              {(text, i) => {
                const idx = () => c().history().length + i();
                return (
                  <div
                    id={`${props.id}-${idx()}`}
                    role="option"
                    aria-selected={c().active() === idx()}
                    onMouseDown={(e) => {
                      // Keep focus in the field.
                      e.preventDefault();
                      c().close();
                      props.onPick(text);
                    }}
                    style={{
                      padding: '2px 10px',
                      'border-radius': '12px',
                      border: '1px solid var(--border-subtle)',
                      background: c().active() === idx() ? 'var(--accent)' : 'var(--surface-2)',
                      color: c().active() === idx() ? '#fff' : 'var(--text-primary)',
                      'font-size': 'var(--font-caption)',
                      cursor: 'pointer',
                      'max-width': '260px',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                      'white-space': 'nowrap',
                    }}
                  >
                    {text}
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
};
