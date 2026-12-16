/**
 * Browser profiles — the list of project jars, and "open this page on
 * another profile".
 *
 * Rust owns the index (`browser_profiles_list`) and records a project the
 * first time a tab opens on it, so this list is only ever refreshed from Rust,
 * never edited here.
 *
 * A tab's profile is fixed when its webview is created (Rust refuses to
 * re-open a live tab on another one). Moving a page to another profile is
 * therefore a **new panel** with the same URL, optionally closing the old one.
 */

import { PRIVATE_PROFILE, isPrivateShortcut } from '../lib/private-browsing';
import { listen } from '@tauri-apps/api/event';
import { createSignal } from 'solid-js';

import {
  browserProfileDelete,
  browserProfilesList,
  type BrowserProfileDeleted,
  type BrowserProfileInfo,
  type TabProfile,
} from '../lib/commands';
import { isTauri } from '../lib/platform';
import { browserStore } from './browser';
import { searchHome } from './search-engine';
import { dataStore } from './data';

const [profiles, setProfiles] = createSignal<readonly BrowserProfileInfo[] | null>(null);
const [loadError, setLoadError] = createSignal<string | null>(null);

/** Known project profiles, `null` before the first answer. Reactive. */
export const browserProfiles = profiles;
export const browserProfilesError = loadError;

/** Ask Rust for the list. Resolves with it, or `null` when it failed. */
export async function refreshBrowserProfiles(): Promise<readonly BrowserProfileInfo[] | null> {
  if (typeof window === 'undefined' || !isTauri()) return null;
  try {
    const list = await browserProfilesList();
    setProfiles(Array.isArray(list) ? list : []);
    setLoadError(null);
    return profiles();
  } catch (error) {
    setLoadError(String(error));
    return null;
  }
}

/** Delete a project jar. Rejects with Rust's message (in use, for one). Refreshes the list either way. */
export async function deleteBrowserProfile(id: string): Promise<BrowserProfileDeleted> {
  try {
    return await browserProfileDelete(id);
  } finally {
    void refreshBrowserProfiles();
  }
}

/**
 * Open the page a browser panel is on in a new panel on `profile`, and
 * optionally close the old panel. Returns the new panel's id, or `null` when
 * `panelId` is not a browser panel.
 */
export function openPanelInProfile(panelId: string, profile: TabProfile, opts: { closeOld?: boolean } = {}): string | null {
  const panel = dataStore.panels.find((p) => p.id === panelId);
  if (!panel || panel.kind !== 'browser') return null;
  const url = browserStore.currentUrl(panelId) ?? panel.browserUrl ?? searchHome();
  const id = dataStore.spawnBrowserPanel(url, { profile });
  if (opts.closeOld) dataStore.closePanel(panelId);
  // Rust adds a project to its index when the tab opens; pick it up shortly.
  if (profile.kind === 'project') setTimeout(() => void refreshBrowserProfiles(), 1_500);
  return id;
}

/**
 * "New private window" (#213): a browser panel on the ephemeral profile, on the
 * search home. Used by the topbar button and ⌘⇧N / Ctrl+Shift+N. Returns the id.
 */
export function openPrivateWindow(url?: string): string {
  return dataStore.spawnBrowserPanel(url, { profile: PRIVATE_PROFILE });
}

const PRIVATE_DUPLICATE_MS = 80;
let lastPrivatePress: { source: 'dom' | 'menu'; at: number } | null = null;

/** False when the other source just delivered this same press (menu and keydown can both fire). */
export function shouldOpenPrivate(source: 'dom' | 'menu', now = Date.now()): boolean {
  const last = lastPrivatePress;
  lastPrivatePress = { source, at: now };
  return !(last && last.source !== source && now - last.at < PRIVATE_DUPLICATE_MS);
}

/**
 * ⌘⇧N / Ctrl+Shift+N opens a private window. Two routes: the keydown (only while
 * Astral's own UI has focus) and, on macOS, the native File menu item that emits
 * `browser:private-window-shortcut` even while a page webview has focus.
 * Returns the uninstall function.
 */
export function installPrivateWindowShortcut(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!isPrivateShortcut(e)) return;
    e.preventDefault();
    if (shouldOpenPrivate('dom')) openPrivateWindow();
  };
  target.addEventListener('keydown', onKey as EventListener);
  let unlisten: (() => void) | null = null;
  let disposed = false;
  if (isTauri()) {
    listen('browser:private-window-shortcut', () => {
      if (shouldOpenPrivate('menu')) openPrivateWindow();
    })
      .then((u) => (disposed ? u() : (unlisten = u)))
      .catch(() => {});
  }
  return () => {
    target.removeEventListener('keydown', onKey as EventListener);
    disposed = true;
    unlisten?.();
  };
}

/** For tests. */
export function resetBrowserProfilesForTests(list: readonly BrowserProfileInfo[] | null = null): void {
  setProfiles(list);
  setLoadError(null);
}
