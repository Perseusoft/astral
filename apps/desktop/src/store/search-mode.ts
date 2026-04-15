import { createSignal } from 'solid-js';

export type SearchMode = 'uadp' | 'web';

/**
 * UADP is the canonical, always-default mode for Astral. Users can flip to
 * Web mid-session for ad-hoc internet searches, but every fresh session
 * starts back on UADP — it's the primary experience of the browser.
 * We persist the current choice only for the lifetime of the tab (so
 * same-session reloads keep context) and reset to UADP on new sessions.
 */
const DEFAULT_MODE: SearchMode = 'uadp';
const SESSION_KEY = 'astral:search-mode';

function readSessionMode(): SearchMode {
  if (typeof window === 'undefined') return DEFAULT_MODE;
  // Clean up the legacy localStorage key from when we used to persist
  // across sessions. No-op for fresh installs.
  try { localStorage.removeItem('astral:search-mode'); } catch {}
  const stored = sessionStorage.getItem(SESSION_KEY);
  if (stored === 'uadp' || stored === 'web') return stored;
  return DEFAULT_MODE;
}

const [searchMode, setSearchModeSignal] = createSignal<SearchMode>(readSessionMode());

export function setMode(mode: SearchMode) {
  setSearchModeSignal(mode);
  if (typeof window !== 'undefined') {
    sessionStorage.setItem(SESSION_KEY, mode);
  }
}

export function toggleMode() {
  setMode(searchMode() === 'uadp' ? 'web' : 'uadp');
}

export { searchMode };
