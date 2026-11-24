/**
 * Optional search suggestions under a browser panel's address field (#120).
 *
 * Off unless the user turned it on in Settings. The field keeps focus
 * (combobox pattern): Down/Up move the highlight, Enter on a highlighted entry
 * searches it, Escape closes the list. The list is a strip in the panel's own
 * layout, not a popup over the webview. Nothing is asked in a private tab;
 * Rust refuses it as well. Text that looks like an address is never sent.
 */

import { type Accessor, type Component, For, Show, createSignal, onCleanup } from 'solid-js';
import { searchSuggest } from '../../lib/commands';
import { SEARCH_ENGINES } from '../../lib/search-engines';
import { moveActive, worthSuggesting } from '../../lib/search-suggest-nav';
import { language } from '../../store/language';
import { searchEngine, searchSuggestions } from '../../store/search-engine';
import { t } from '../../i18n';

export const SUGGEST_DEBOUNCE_MS = 250;

export interface SearchSuggestController {
  items: Accessor<string[]>;
  active: Accessor<number>;
  /** Call on every edit of the field. */
  onInput(text: string): void;
  /** Call from the field's keydown; true when the key was used. */
  onKeyDown(e: KeyboardEvent, pick: (text: string) => void): boolean;
  close(): void;
}

export function createSearchSuggest(tabId: string, isPrivate: () => boolean): SearchSuggestController {
  const [items, setItems] = createSignal<string[]>([]);
  const [active, setActive] = createSignal(-1);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  function close() {
    clearTimeout(timer);
    seq++;
    setItems([]);
    setActive(-1);
  }
  onCleanup(close);

  function onInput(text: string) {
    close();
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

  function onKeyDown(e: KeyboardEvent, pick: (text: string) => void): boolean {
    const list = items();
    if (list.length === 0) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(moveActive(active(), e.key, list.length));
      return true;
    }
    if (e.key === 'Enter' && active() >= 0 && active() < list.length) {
      e.preventDefault();
      const text = list[active()];
      close();
      pick(text);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return true;
    }
    return false;
  }

  return { items, active, onInput, onKeyDown, close };
}

export const SearchSuggestList: Component<{
  id: string;
  controller: SearchSuggestController;
  onPick: (text: string) => void;
}> = (props) => (
  <Show when={props.controller.items().length > 0}>
    <div
      id={props.id}
      role="listbox"
      aria-label={t('search.suggest.label')}
      data-search-suggest
      style={{
        display: 'flex',
        'flex-wrap': 'wrap',
        gap: '4px',
        padding: '4px 8px',
        background: 'var(--surface-1)',
        'border-bottom': '1px solid var(--border-subtle)',
        'flex-shrink': '0',
      }}
    >
      <For each={props.controller.items()}>
        {(text, i) => (
          <div
            id={`${props.id}-${i()}`}
            role="option"
            aria-selected={props.controller.active() === i()}
            onMouseDown={(e) => {
              // Keep focus in the field.
              e.preventDefault();
              props.controller.close();
              props.onPick(text);
            }}
            style={{
              padding: '2px 10px',
              'border-radius': '12px',
              border: '1px solid var(--border-subtle)',
              background: props.controller.active() === i() ? 'var(--accent)' : 'var(--surface-2)',
              color: props.controller.active() === i() ? '#fff' : 'var(--text-primary)',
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
        )}
      </For>
    </div>
  </Show>
);
