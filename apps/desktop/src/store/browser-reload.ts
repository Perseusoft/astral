/**
 * Reload of browser tabs (#169). Triggers: `browser:reload-shortcut` from the
 * native menu (Cmd+R / Shift+Cmd+R on macOS; works while the page has focus)
 * and a window keydown (the only route on Windows and Linux, which have no
 * menu, and for F5 everywhere; it only fires while Astral's own UI has focus).
 * A menu item and a keydown can both fire for one press, so `shouldReload`
 * drops the second.
 *
 * With no browser panel the shortcut does nothing; the keydown still calls
 * preventDefault so the webview's own reload cannot reload Astral's UI.
 */

import { listen } from '@tauri-apps/api/event';
import { isReloadAction, reloadActionForKey, resolveReloadTarget, type ReloadAction } from '../lib/browser-reload';
import { dataStore, frontmostBrowserPanelId } from './data';
import { browserStore } from './browser';
import { lastUsedBrowserPanel } from './browser-zoom';

const DUPLICATE_WINDOW_MS = 80;
let lastPress: { source: 'dom' | 'menu'; action: ReloadAction; at: number } | null = null;

/** False when the other source just delivered this same action. */
export function shouldReload(source: 'dom' | 'menu', action: ReloadAction, now = Date.now()): boolean {
  const last = lastPress;
  lastPress = { source, action, at: now };
  return !(last && last.source !== source && last.action === action && now - last.at < DUPLICATE_WINDOW_MS);
}

export function resetReloadGuard(): void {
  lastPress = null;
}

/** Reload the panel a shortcut targets, if any. Returns the panel id acted on. */
export function reloadShortcutTarget(action: ReloadAction): string | null {
  const t = resolveReloadTarget(false, lastUsedBrowserPanel(), frontmostBrowserPanelId(dataStore.panels));
  if (t.kind !== 'panel') return null;
  const run = action === 'hard' ? browserStore.hardReload(t.id) : browserStore.reload(t.id);
  void run.catch((error) => console.warn('[browser] reload failed:', error));
  return t.id;
}

function onKeyDown(e: KeyboardEvent): void {
  const action = reloadActionForKey(e);
  if (!action) return;
  // Always swallowed: the default would reload Astral's own UI.
  e.preventDefault();
  if (shouldReload('dom', action)) reloadShortcutTarget(action);
}

/** Installs the Tauri listener and the keydown; returns the cleanup. Called once from App. */
export function installBrowserReloadBridge(): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  listen<{ action: ReloadAction }>('browser:reload-shortcut', (event) => {
    const action = event.payload?.action;
    if (!isReloadAction(action) || !shouldReload('menu', action)) return;
    reloadShortcutTarget(action);
  })
    .then((u) => (disposed ? u() : (unlisten = u)))
    .catch(() => {});
  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    disposed = true;
    unlisten?.();
  };
}
