/**
 * Page zoom of browser tabs. Rust owns the webview's zoom (`browser_tab_set_zoom`);
 * this mirrors the factor per tab for the address-bar pill, remembers it per
 * origin (`lib/browser-zoom.ts`) and re-applies it when a tab loads a page.
 *
 * Triggers: the pill, Cmd/Ctrl + =/-/0 while Astral's chrome has focus
 * (`handleZoomKey`), and `browser:zoom-shortcut` from the native menu, which
 * works while the page has focus. Both keyboard routes can fire for one key
 * press, so `shouldApply` drops the second one.
 */

import { createStore } from 'solid-js/store';
import { listen } from '@tauri-apps/api/event';
import { browserTabSetZoom } from '../lib/commands';
import { clampZoom, loadZoomFor, saveZoomFor, stepZoom, zoomActionForKey, type ZoomAction } from '../lib/browser-zoom';
import { dataStore, frontmostBrowserPanelId } from './data';
import { browserStore } from './browser';

const [zoomState, setZoomState] = createStore<Record<string, number>>({});

/** The zoom factor of a tab as last applied (1 when untouched). */
export function tabZoom(panelId: string): number {
  return zoomState[panelId] ?? 1;
}

/** Two sources (DOM keydown, native menu) reporting one key press land within this. */
const DUPLICATE_WINDOW_MS = 80;
let lastKeyboard: { source: 'dom' | 'menu'; action: ZoomAction; at: number } | null = null;

/** False when the other keyboard source just delivered this same action. */
export function shouldApply(source: 'dom' | 'menu', action: ZoomAction, now = Date.now()): boolean {
  const last = lastKeyboard;
  lastKeyboard = { source, action, at: now };
  return !(last && last.source !== source && last.action === action && now - last.at < DUPLICATE_WINDOW_MS);
}

export function resetZoomGuard(): void {
  lastKeyboard = null;
}

/** Applies `factor` to a tab and remembers it for the tab's current origin. */
export async function setTabZoom(panelId: string, factor: number): Promise<number | null> {
  try {
    const applied = clampZoom(await browserTabSetZoom(panelId, clampZoom(factor)));
    setZoomState(panelId, applied);
    const url = browserStore.currentUrl(panelId);
    if (url) saveZoomFor(url, applied);
    return applied;
  } catch (e) {
    console.warn('[browser] zoom failed:', e);
    return null;
  }
}

export function zoomTab(panelId: string, action: ZoomAction): Promise<number | null> {
  return setTabZoom(panelId, stepZoom(tabZoom(panelId), action));
}

/**
 * Keydown inside a panel's address bar. Returns true when it was a zoom key
 * (the caller has already had `preventDefault` called).
 */
export function handleZoomKey(panelId: string, e: KeyboardEvent): boolean {
  const action = zoomActionForKey(e);
  if (!action) return false;
  e.preventDefault();
  if (shouldApply('dom', action)) void zoomTab(panelId, action);
  return true;
}

/** Re-applies the remembered zoom of the page a tab just loaded. */
function onPageLoaded(panelId: string, url: string): void {
  const remembered = loadZoomFor(url);
  // A webview may start a new document at 100 %, so a remembered zoom is
  // always sent; 1 only when the tab is known to be off it.
  if (remembered === 1 && tabZoom(panelId) === 1) return;
  void browserTabSetZoom(panelId, remembered)
    .then((applied) => setZoomState(panelId, clampZoom(applied)))
    .catch((e) => console.warn('[browser] zoom restore failed:', e));
}

/** Installs the Tauri listeners; returns the cleanup. Called once from App. */
export function installBrowserZoomBridge(): () => void {
  const unlisten: Array<() => void> = [];
  let disposed = false;
  const add = (p: Promise<() => void>) =>
    p.then((u) => (disposed ? u() : unlisten.push(u))).catch(() => {});

  add(listen<{ tab_id: string; url: string }>('browser:page-loaded', (event) => {
    onPageLoaded(event.payload.tab_id, event.payload.url);
  }));
  add(listen<{ action: ZoomAction }>('browser:zoom-shortcut', (event) => {
    const action = event.payload.action;
    if (action !== 'in' && action !== 'out' && action !== 'reset') return;
    const id = frontmostBrowserPanelId(dataStore.panels);
    if (!id || !shouldApply('menu', action)) return;
    void zoomTab(id, action);
  }));
  return () => {
    disposed = true;
    unlisten.splice(0).forEach((u) => u());
  };
}
