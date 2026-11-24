import { type Component, For, Show } from 'solid-js';
import { t } from '../../i18n';
import { SEARCH_ENGINES, SEARCH_ENGINE_IDS } from '../../lib/search-engines';
import { searchEngine, searchSuggestions, setSearchEngine, setSearchSuggestions } from '../../store/search-engine';

const CARD = {
  background: 'var(--surface-1)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '12px',
  padding: '14px 16px',
} as const;

/**
 * The web search engine the address bar uses, and the optional suggestions (#120).
 * Engines are named in text; the suggestions switch is off until the user turns
 * it on, and says what it sends and where.
 */
const SearchEngineRow: Component = () => {
  const suggestionsAvailable = () => SEARCH_ENGINES[searchEngine()].suggestions;
  return (
    <div data-search-engine-row style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.search_engine')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.search_engine.hint')}
          </div>
        </div>
        <select
          data-search-engine-select
          aria-label={t('settings.search_engine')}
          value={searchEngine()}
          onChange={(e) => setSearchEngine(e.currentTarget.value)}
          style={{
            padding: '6px 10px',
            'border-radius': '8px',
            border: '1px solid var(--border-subtle)',
            background: 'var(--surface-2)',
            color: 'var(--text-primary)',
            'font-family': 'inherit',
            'font-size': 'var(--font-caption)',
          }}
        >
          <For each={SEARCH_ENGINE_IDS}>
            {(id) => <option value={id} selected={searchEngine() === id}>{SEARCH_ENGINES[id].name}</option>}
          </For>
        </select>
      </div>
      <label style={{ display: 'flex', gap: '10px', 'align-items': 'flex-start', cursor: 'pointer' }}>
        <input
          type="checkbox"
          data-search-suggestions-toggle
          checked={searchSuggestions()}
          onChange={(e) => setSearchSuggestions(e.currentTarget.checked)}
          style={{ 'margin-top': '2px' }}
        />
        <span style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
          <span style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)' }}>{t('settings.search_suggestions')}</span>
          <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.search_suggestions.hint')}
          </span>
          <Show when={searchSuggestions() && !suggestionsAvailable()}>
            <span data-search-suggestions-unavailable style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-ghost)' }}>
              {t('settings.search_suggestions.unavailable', { engine: SEARCH_ENGINES[searchEngine()].name })}
            </span>
          </Show>
        </span>
      </label>
    </div>
  );
};

export default SearchEngineRow;
