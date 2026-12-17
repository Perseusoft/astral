/**
 * Page zoom of browser tabs. Rust owns the webview's zoom (`browser_tab_set_zoom`);
 * this mirrors the factor per tab for the address-bar pill, remembers it per
 * origin (`lib/browser-zoom.ts`) and re-applies it when a tab loads a page.
 *
 * Triggers: the pill, Cmd/Ctrl + =/-/0 pressed in a panel's chrome (a window
 * keydown; the only route on Windows and Linux), and `browser:zoom-shortcut` from the native menu, which
 * works while the page has focus. Both keyboard routes can fire for one key
 * press, so `shouldApply` drops the second one.
 */

import { createStore } from 'solid-js/store';
import { listen } from '@tauri-apps/api/event';
import { browserTabSetZoom } from '../lib/commands';
import {
  clampZoom, loadZoomFor, resolveZoomTarget, saveZoomFor, stepZoom, zoomActionForKey, zoomOriginOf, type ZoomAction,
} from '../lib/browser-zoom';
import { dataStore, persistablePanels } from './data';
import { findPanelOfTab, panelTabIds } from '../lib/browser-tabs';
import { browserStore } from './browser';

const [zoomState, setZoomState] = createStore<Record<string, number>>({});

/** The zoom factor of a tab as last applied (1 when untouched). */
export function tabZoom(panelId: string): number {
  return zoomState[panelId] ?? 1;
}

// Bumped when a keyboard shortcut zoomed a tab, so the dial can flash: the
// user pressed a key in the page and has nothing else to tell them it worked.
const [zoomPulses, setZoomPulses] = createStore<Record<string, number>>({});

/** Counts the shortcut zooms of a tab (0 before the first). */
export function zoomPulse(panelId: string): number {
  return zoomPulses[panelId] ?? 0;
}

function pulse(panelId: string): void {
  setZoomPulses(panelId, (zoomPulses[panelId] ?? 0) + 1);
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

/**
 * Whether a tab's zoom may be written to or read from the per-origin memory.
 * Ephemeral tabs follow `persistablePanels` ("nothing persisted"), and a tab
 * that is not a panel of ours (chat Browse tabs) is never remembered either.
 * Their zoom still works, for the life of the tab.
 */
function isPersistable(panelId: string): boolean {
  return !!findPanelOfTab(persistablePanels(dataStore.panels), panelId);
}

// Per-tab sequencing: the state moves at once (so fast clicks keep their
// steps), calls to Rust run one after another, and only the latest request of
// a tab is sent: a request that was overtaken is skipped.
const latest = new Map<string, number>();
const chain = new Map<string, Promise<unknown>>();
let seq = 0;

function inFlight(panelId: string): boolean {
  return chain.has(panelId);
}

function send(panelId: string, factor: number): Promise<number | null> {
  const id = ++seq;
  latest.set(panelId, id);
  const prev = chain.get(panelId) ?? Promise.resolve();
  const run: Promise<number | null> = prev.then(async () => {
    if (latest.get(panelId) !== id) return null;
    try {
      const applied = clampZoom(await browserTabSetZoom(panelId, factor));
      if (latest.get(panelId) === id) setZoomState(panelId, applied);
      return applied;
    } catch (e) {
      console.warn('[browser] zoom failed:', e);
      if (latest.get(panelId) === id) setZoomState(panelId, undefined as never);
      return null;
    }
  });
  chain.set(panelId, run);
  void run.finally(() => {
    if (chain.get(panelId) === run) {
      chain.delete(panelId);
      latest.delete(panelId);
    }
  });
  return run;
}

/**
 * Applies a zoom the user chose to a tab, remembers it for the tab's origin and
 * carries it to the other open tabs of that origin (persistable ones only).
 */
export async function setTabZoom(panelId: string, factor: number): Promise<number | null> {
  const wanted = clampZoom(factor);
  setZoomState(panelId, wanted); // optimistic
  const applied = await send(panelId, wanted);
  if (applied === null) return null;
  const url = browserStore.currentUrl(panelId);
  if (url && isPersistable(panelId)) {
    saveZoomFor(url, applied);
    const origin = zoomOriginOf(url);
    // Every tab of every persistable browser panel, shown or not (#214).
    for (const p of persistablePanels(dataStore.panels)) {
      if (p.kind !== 'browser') continue;
      for (const tabId of panelTabIds(p)) {
        if (tabId === panelId) continue;
        const other = browserStore.currentUrl(tabId);
        if (!other || zoomOriginOf(other) !== origin || tabZoom(tabId) === applied) continue;
        setZoomState(tabId, applied);
        void send(tabId, applied);
      }
    }
  }
  return applied;
}

export function zoomTab(panelId: string, action: ZoomAction): Promise<number | null> {
  return setTabZoom(panelId, stepZoom(tabZoom(panelId), action));
}

/** The tab closed: drop what was held for it. */
export function forgetTabZoom(panelId: string): void {
  setZoomState(panelId, undefined as never);
  setZoomPulses(panelId, undefined as never);
  latest.delete(panelId);
  chain.delete(panelId);
  if (focusedPanel === panelId) focusedPanel = null;
}

/**
 * Focus rule for the shortcuts. A tab's page is a native webview, so the main
 * window never sees where focus is inside it; what it does see is the last
 * pointer or focus event inside Astral's own DOM. `focusedPanel` is the browser
 * panel (`[data-browser-panel]`, or the floating frame around one) where that
 * last event landed, and null when it landed anywhere else (chat, a sheet, the
 * canvas). Clicks on the page itself are native and leave it as it was, which
 * is right: the user is still in that panel. Both the menu event and the
 * keydown act on it, so a panel the user is not using is never zoomed.
 */
let focusedPanel: string | null = null;

export function panelIdOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const own = target.closest<HTMLElement>('[data-browser-panel]');
  if (own) return own.dataset.browserPanel ?? null;
  const frame = target.closest('.astral-floating-panel');
  // The shown tab's body (#214); the others are in the frame too, not drawn.
  return frame?.querySelector<HTMLElement>('[data-browser-panel][data-tab-active]')?.dataset.browserPanel ?? null;
}

/** The browser panel the user last used (chrome focus or pointer), if still open and visible. */
export function lastUsedBrowserPanel(): string | null {
  return resolveZoomTarget(focusedPanel, dataStore.panels);
}

/** A freshly mounted browser panel has focus until the user goes elsewhere. */
export function adoptZoomFocus(panelId: string): void {
  if (focusedPanel === null) focusedPanel = panelId;
}

/** Test hook. */
export function resetZoomFocus(): void {
  focusedPanel = null;
}

/** A zoom key pressed inside a browser panel's chrome. Returns whether it was handled. */
function onKeyDown(e: KeyboardEvent): void {
  const action = zoomActionForKey(e);
  if (!action) return;
  const id = resolveZoomTarget(panelIdOf(e.target), dataStore.panels);
  if (!id) return;
  e.preventDefault();
  if (shouldApply('dom', action)) {
    pulse(id);
    void zoomTab(id, action);
  }
}

function onFocusEvent(e: Event): void {
  focusedPanel = panelIdOf(e.target);
}

/** Re-applies the remembered zoom of the page a tab just loaded. */
function onPageLoaded(panelId: string, url: string): void {
  // The user zoomed after this page started loading: theirs is newer.
  if (inFlight(panelId)) return;
  const target = isPersistable(panelId) ? loadZoomFor(url) : tabZoom(panelId);
  // A webview may start a new document at 100 %, so a zoom other than 1 is
  // always sent; 1 only when the tab is known to be off it.
  if (target === 1 && tabZoom(panelId) === 1) return;
  setZoomState(panelId, target);
  void send(panelId, target);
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
  // Fired when the load starts, so the site's zoom lands before the page paints.
  add(listen<{ tab_id: string; url: string }>('browser:page-loading', (event) => {
    onPageLoaded(event.payload.tab_id, event.payload.url);
  }));
  add(listen<{ action: ZoomAction }>('browser:zoom-shortcut', (event) => {
    const action = event.payload.action;
    if (action !== 'in' && action !== 'out' && action !== 'reset') return;
    const id = resolveZoomTarget(focusedPanel, dataStore.panels);
    if (!id || !shouldApply('menu', action)) return;
    pulse(id);
    void zoomTab(id, action);
  }));
  // The macOS menu accelerator takes the key before the page sees it; Windows
  // and Linux have no menu, so this keydown is their only route. One handler
  // serves both (`shouldApply` drops a duplicate if both fire).
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('pointerdown', onFocusEvent, true);
  document.addEventListener('focusin', onFocusEvent, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('pointerdown', onFocusEvent, true);
    document.removeEventListener('focusin', onFocusEvent, true);
    disposed = true;
    unlisten.splice(0).forEach((u) => u());
  };
}
