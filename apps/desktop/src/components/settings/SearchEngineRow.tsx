import { type Component, For, Show } from 'solid-js';
import { Select, Switch } from '@astral/astral-ui';
import { t } from '../../i18n';
import { SEARCH_ENGINES, SEARCH_ENGINE_IDS } from '../../lib/search-engines';
import { searchEngine, searchSuggestions, setSearchEngine, setSearchSuggestions } from '../../store/search-engine';
import { SettingsCallout, SettingsRow } from './SettingsLayout';

/**
 * The web search engine the address bar uses, and the optional suggestions (#120).
 * Engines are named in text; the suggestions switch is off until the user turns
 * it on, and says what it sends and where.
 *
 * Renders rows for a `SettingsGroup`, not a card of its own.
 */
const SearchEngineRow: Component = () => {
  const suggestionsAvailable = () => SEARCH_ENGINES[searchEngine()].suggestions;
  return (
    <>
      <SettingsRow
        data-search-engine-row
        label={t('settings.search_engine')}
        description={t('settings.search_engine.summary')}
        details={t('settings.search_engine.hint')}
      >
        <Select
          data-search-engine-select
          aria-label={t('settings.search_engine')}
          value={searchEngine()}
          onChange={(e) => setSearchEngine(e.currentTarget.value)}
        >
          <For each={SEARCH_ENGINE_IDS}>
            {(id) => <option value={id} selected={searchEngine() === id}>{SEARCH_ENGINES[id].name}</option>}
          </For>
        </Select>
      </SettingsRow>
      <SettingsRow
        labelId="search-suggestions-label"
        label={t('settings.search_suggestions')}
        description={t('settings.search_suggestions.summary')}
        details={t('settings.search_suggestions.hint')}
      >
        <Switch
          data-search-suggestions-toggle
          aria-labelledby="search-suggestions-label"
          checked={searchSuggestions()}
          onChange={setSearchSuggestions}
        />
      </SettingsRow>
      <Show when={searchSuggestions() && !suggestionsAvailable()}>
        <SettingsCallout variant="info" data-search-suggestions-unavailable>
          {t('settings.search_suggestions.unavailable', { engine: SEARCH_ENGINES[searchEngine()].name })}
        </SettingsCallout>
      </Show>
    </>
  );
};

export default SearchEngineRow;
