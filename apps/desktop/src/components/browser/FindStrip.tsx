/**
 * Find in page (#156): the strip at the bottom of a browser panel. It is a flex
 * sibling of the page, so opening it shrinks the native webview instead of
 * drawing over it. Query, "3 of 27", match case and whole word, previous, next
 * and close; under them a scrollable list of matches with a line of context
 * each, like a code search. State and Rust calls live in `store/browser-find.ts`.
 */

import { type Component, For, Show, createEffect, on } from 'solid-js';
import { t } from '../../i18n';
import { counterParts } from '../../lib/browser-find';
import {
  closeFind, findGo, findNext, findPrev, findState, findStep, flushFindSearch, hasPendingSearch,
  setFindQuery, toggleFindOption,
} from '../../store/browser-find';

const iconButton = {
  display: 'flex',
  'align-items': 'center',
  'justify-content': 'center',
  width: '26px',
  height: '26px',
  'flex-shrink': '0',
  'border-radius': '5px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-family': 'inherit',
  'font-size': '12px',
} as const;

const svgProps = {
  width: '13', height: '13', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
} as const;

export const FindStrip: Component<{ panelId: string }> = (props) => {
  let inputRef: HTMLInputElement | undefined;
  let listRef: HTMLDivElement | undefined;
  let rootRef: HTMLDivElement | undefined;
  const state = () => findState(props.panelId);
  const result = () => state()?.result ?? null;
  const parts = () => counterParts(result()?.count ?? 0, result()?.current ?? -1);
  const searched = () => (state()?.query ?? '') !== '' && result() !== null;
  const noMatches = () => searched() && result()!.count === 0;

  // Each open (or Cmd+F again) puts the caret in the query with its text selected.
  createEffect(on(() => state()?.focusTick, () => {
    inputRef?.focus();
    inputRef?.select();
  }));

  // The current match's row stays in view.
  createEffect(on(() => result()?.current, (current) => {
    if (current === undefined || current < 0) return;
    const row = listRef?.querySelector<HTMLElement>(`[data-find-row="${current}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }));

  /** Esc: clear the highlights, close, and leave focus in the panel. */
  function close() {
    const panel = rootRef?.closest<HTMLElement>('[data-browser-panel]');
    if (panel) {
      panel.tabIndex = -1;
      panel.style.outline = 'none';
      panel.focus({ preventScroll: true });
    }
    closeFind(props.panelId);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  function onInputKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      // A query typed a moment ago is searched first; Enter then lands on its first match.
      if (hasPendingSearch(props.panelId)) void flushFindSearch(props.panelId);
      else void (e.shiftKey ? findPrev(props.panelId) : findNext(props.panelId));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      void findStep(props.panelId, e.key === 'ArrowDown' ? 1 : -1);
    }
  }

  function onListKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    void findStep(props.panelId, e.key === 'ArrowDown' ? 1 : -1).then(() => {
      const current = result()?.current ?? -1;
      listRef?.querySelector<HTMLElement>(`[data-find-row="${current}"]`)?.focus();
    });
  }

  const toggleStyle = (on: boolean) => ({
    ...iconButton,
    background: on ? 'var(--accent-bg)' : 'transparent',
    color: on ? 'var(--accent-text)' : 'var(--text-secondary)',
    'border-color': on ? 'var(--accent)' : 'var(--border-subtle)',
  });

  return (
    <div
      ref={rootRef}
      role="search"
      aria-label={t('browser.find.region')}
      data-find-strip={props.panelId}
      onKeyDown={onKeyDown}
      onMouseDown={(e: MouseEvent) => e.stopPropagation()}
      class="astral-find-strip"
      style={{
        display: 'flex',
        'flex-direction': 'column',
        'flex-shrink': '0',
        'border-top': '1px solid var(--border-subtle)',
        background: 'var(--surface-1)',
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '4px', padding: '5px 8px' }}>
        <input
          ref={inputRef}
          type="text"
          data-find-input
          value={state()?.query ?? ''}
          onInput={(e) => setFindQuery(props.panelId, e.currentTarget.value)}
          onKeyDown={onInputKeyDown}
          placeholder={t('browser.find.placeholder')}
          aria-label={t('browser.find.input')}
          spellcheck={false}
          autocomplete="off"
          class="astral-find-input"
          style={{
            flex: '1',
            'min-width': '0',
            padding: '5px 10px',
            'font-size': 'var(--font-small)',
            color: 'var(--text-primary)',
            background: 'var(--surface-2)',
            border: '1px solid var(--border-subtle)',
            'border-radius': '6px',
            'font-family': 'inherit',
          }}
        />
        <span
          data-find-counter
          role="status"
          aria-live="polite"
          style={{
            'min-width': '56px',
            'text-align': 'center',
            'font-size': 'var(--font-caption)',
            color: noMatches() ? 'var(--text-muted)' : 'var(--text-secondary)',
            'font-variant-numeric': 'tabular-nums',
            'white-space': 'nowrap',
          }}
        >
          <Show when={searched()}>
            {noMatches()
              ? t('browser.find.none')
              : t('browser.find.counter', { current: String(parts().position), total: String(parts().total) })}
          </Show>
        </span>
        <button
          type="button"
          data-find-case
          aria-pressed={state()?.options.matchCase ? 'true' : 'false'}
          aria-label={t('browser.find.match_case')}
          title={t('browser.find.match_case')}
          onClick={() => toggleFindOption(props.panelId, 'matchCase')}
          style={toggleStyle(state()?.options.matchCase === true)}
        >
          Aa
        </button>
        <button
          type="button"
          data-find-word
          aria-pressed={state()?.options.wholeWord ? 'true' : 'false'}
          aria-label={t('browser.find.whole_word')}
          title={t('browser.find.whole_word')}
          onClick={() => toggleFindOption(props.panelId, 'wholeWord')}
          style={{ ...toggleStyle(state()?.options.wholeWord === true), 'text-decoration': 'underline' }}
        >
          ab
        </button>
        <button
          type="button"
          data-find-prev
          aria-label={t('browser.find.prev')}
          title={t('browser.find.prev')}
          disabled={!result() || result()!.count === 0}
          onClick={() => void findPrev(props.panelId)}
          style={iconButton}
        >
          <svg {...svgProps}><polyline points="18 15 12 9 6 15" /></svg>
        </button>
        <button
          type="button"
          data-find-next
          aria-label={t('browser.find.next')}
          title={t('browser.find.next')}
          disabled={!result() || result()!.count === 0}
          onClick={() => void findNext(props.panelId)}
          style={iconButton}
        >
          <svg {...svgProps}><polyline points="6 9 12 15 18 9" /></svg>
        </button>
        <button
          type="button"
          data-find-close
          aria-label={t('browser.find.close')}
          title={t('browser.find.close')}
          onClick={close}
          style={iconButton}
        >
          <svg {...svgProps}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
        </button>
      </div>

      <Show when={searched() && result()!.highlight === false}>
        <div data-find-hint style={{ padding: '0 10px 5px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
          {t('browser.find.single_highlight')}
        </div>
      </Show>

      <Show when={noMatches()}>
        <div
          data-find-empty
          style={{ padding: '10px', 'text-align': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}
        >
          {t('browser.find.no_matches_hint')}
        </div>
      </Show>

      <Show when={searched() && result()!.count > 0}>
        <div
          ref={listRef}
          role="listbox"
          aria-label={t('browser.find.results')}
          data-find-list
          onKeyDown={onListKeyDown}
          style={{ 'max-height': '172px', 'overflow-y': 'auto', 'border-top': '1px solid var(--border-subtle)' }}
        >
          <For each={result()!.matches}>
            {(m) => {
              const current = () => m.index === result()!.current;
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={current() ? 'true' : 'false'}
                  data-find-row={m.index}
                  data-current={current() ? '' : undefined}
                  tabIndex={current() ? 0 : -1}
                  onClick={() => void findGo(props.panelId, m.index)}
                  class="astral-find-row"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '3px 10px 3px 8px',
                    border: 'none',
                    'border-left': `2px solid ${current() ? 'var(--accent)' : 'transparent'}`,
                    background: current() ? 'var(--accent-bg)' : 'transparent',
                    color: 'var(--text-secondary)',
                    'text-align': 'left',
                    cursor: 'pointer',
                    'font-family': 'inherit',
                    'font-size': 'var(--font-caption)',
                    'white-space': 'nowrap',
                    overflow: 'hidden',
                    'text-overflow': 'ellipsis',
                  }}
                >
                  <span data-find-before>{m.snippet.before}</span>
                  <mark
                    data-find-match
                    style={{ background: 'var(--accent-bg)', color: 'var(--accent-text)', 'font-weight': '600', 'border-radius': '2px', padding: '0 1px' }}
                  >
                    {m.snippet.match}
                  </mark>
                  <span data-find-after>{m.snippet.after}</span>
                </button>
              );
            }}
          </For>
          <Show when={result()!.truncated}>
            <div data-find-truncated style={{ padding: '5px 10px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
              {t('browser.find.truncated', { shown: String(result()!.matches.length), total: String(result()!.count) })}
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};
