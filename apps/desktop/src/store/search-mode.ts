import { createSignal } from 'solid-js';

export type SearchMode = 'uadp' | 'web';

const STORAGE_KEY = 'astral:search-mode';

function readPersistedMode(): SearchMode {
  if (typeof window === 'undefined') return 'uadp';
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'uadp' || stored === 'web') return stored;
  return 'uadp';
}

const [searchMode, setSearchModeSignal] = createSignal<SearchMode>(readPersistedMode());

export function setMode(mode: SearchMode) {
  setSearchModeSignal(mode);
  localStorage.setItem(STORAGE_KEY, mode);
}

export function toggleMode() {
  setMode(searchMode() === 'uadp' ? 'web' : 'uadp');
}

export { searchMode };
