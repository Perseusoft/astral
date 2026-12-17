import { createStore } from 'solid-js/store';
import { t } from '../i18n';
import { createSignal, onCleanup, createEffect } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import {
  browserTabOpen,
  browserTabSetBounds,
  browserTabHide,
  browserTabNavigate,
  browserTabClose,
  browserTabToggleDevtools,
  browserTabClearSiteData,
  browserTabHardReload,
  type ClearSiteDataResult,
  type SiteDataKind,
  type TabProfile,
} from '../lib/commands';
import { recordSiteVisit } from './visited-sites';
import { searchHome, searchUrlFor } from './search-engine';
import { isDetached } from './tabwin-state';
import { nativeLayers } from './native-layers';

/**
 * Standard metadata of the page a tab shows, read and sanitised by Rust (`browser:page-meta`). Memory only:
 * never persisted, so a private tab leaves nothing behind. `favicon` is a `data:image/` URL Rust fetched (the
 * main window's CSP is not loosened for page images).
 */
export interface PageMeta {
  /** The page it describes. A meta for another host than the tab's current one is dropped. */
  url: string;
  favicon: string | null;
  themeColor: string | null;
  siteName: string;
  description: string;
  ogTitle: string;
  ogImage: string | null;
  ogType: string;
  canonical: string | null;
  lang: string;
}

export interface BrowserPanelState {
  history: string[];
  current: number;
  title: string;
  isLoading: boolean;
  /** See [`PageMeta`]. Cleared when the tab moves to another host. */
  meta?: PageMeta;
  /**
   * Why the webview could not be created (Rust's message), e.g. a project
   * profile on macOS before 14. Shown by the panel instead of a blank page.
   */
  openError?: string;
  /**
   * Why the last navigation (navigate, back, forward, reload) was refused by
   * Rust. Cleared when the next one starts or a page loads. `failedUrl` is what
   * a retry goes to.
   */
  error?: string;
  failedUrl?: string;
}

interface State {
  panels: Record<string, BrowserPanelState>;
}

const [state, setState] = createStore<State>({ panels: {} });

/** Tabs opened on the ephemeral profile (#213): nothing they do may be persisted. */
const privateTabs = new Set<string>();

// ── Overlay blockers ──────────────────────────────────────────────────────────
// Native webviews live in the OS layer and always render above the HTML, so any
// modal / sheet / dropdown rendered with z-index would be covered by the
// browser panels. To compensate, components that show such overlays register
// themselves as blockers — while at least one is active, browser panels hide
// their webviews (move them off-screen) and restore them when the overlay
// closes.
const [overlayBlockers, setOverlayBlockers] = createSignal<Set<string>>(new Set());

export const browserOverlays = {
  /** Returns true when at least one overlay blocker is active. */
  isBlocked(): boolean {
    return overlayBlockers().size > 0;
  },
  block(id: string) {
    setOverlayBlockers((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  },
  unblock(id: string) {
    setOverlayBlockers((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  },
};

/**
 * Reactive helper: while `when()` is true, register `id` as a blocker so
 * browser panels hide their webviews. Auto-unblocks on cleanup.
 *
 * `maskable` is for a bounded popover or drawer (not a full-window sheet). Where
 * the platform masks native webviews (`nativeLayers.masks()`, macOS today, #185)
 * it does not block: the popover's root carries `data-native-shell`, so it is a
 * hole cut in the live page instead of a "Preview paused" card on every browser
 * panel. Where masks are off (Windows, Linux, or before Rust answers) it blocks
 * exactly like any other blocker.
 */
export function useBrowserBlocker(id: string, when: () => boolean, opts?: { maskable?: boolean }) {
  createEffect(() => {
    if (when() && !(opts?.maskable && nativeLayers.masks())) browserOverlays.block(id);
    else browserOverlays.unblock(id);
  });
  onCleanup(() => browserOverlays.unblock(id));
}

export function normalizeUserUrl(input: string): string {
  // NOTE: named `raw`, not `t` — `t` is the translation function.
  const raw = input.trim();
  if (!raw) return searchHome();
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(raw)) return 'https://' + raw;
  return searchUrlFor(raw);
}

/**
 * Tabs whose native webview has been asked for (`browser_tab_open` sent) and
 * not closed since. Not reactive: only read to decide between "create" and
 * "move", never rendered.
 */
const opened = new Set<string>();

/** Where Rust parks a hidden webview (`commands/browser.rs` `HIDDEN_X/Y`). */
const OFF_SCREEN = -100_000;

type Bounds = { x: number; y: number; w: number; h: number };

/**
 * What Rust was last told about each tab's frame, so an unchanged frame is not
 * sent again (the sync runs on every animation frame while a panel is dragged
 * and whenever any panel moves). `hiddenTabs` is the same for `browser_tab_hide`.
 * Not reactive: only read to skip an IPC call.
 */
const lastBounds = new Map<string, Bounds>();
const hiddenTabs = new Set<string>();

/**
 * Tabs moving to another panel (#214): grouped into a panel, or pulled out into
 * their own. The body that drew the tab unmounts and the one in the new panel
 * mounts; the first must not close the webview (nor forget its drawer, zoom or
 * find state) on the way out. Taken once by that body's cleanup.
 */
const handedOff = new Set<string>();

function sameBounds(a: Bounds, b: Bounds): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function describeError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Point a tab at `url`, and on a refusal undo what the caller changed: stop
 * the spinner, run `rollback`, and record the error for the panel to show.
 */
async function navigateOrFail(panelId: string, url: string, rollback?: () => void): Promise<void> {
  try {
    await browserTabNavigate(panelId, url);
  } catch (e) {
    if (!state.panels[panelId]) return;
    console.error('[browser] navigation failed:', e);
    rollback?.();
    setState('panels', panelId, { isLoading: false, error: describeError(e), failedUrl: url });
  }
}

export const browserStore = {
  getPanel(id: string): BrowserPanelState | undefined {
    return state.panels[id];
  },

  /** The tab is moving to another panel: its current body must not close it (#214). */
  handOff(tabId: string) {
    handedOff.add(tabId);
  },

  /** Called by a body's cleanup: true (once) when the tab moved rather than closed. */
  takeHandOff(tabId: string): boolean {
    return handedOff.delete(tabId);
  },

  /** Whether this tab's webview was already created (by `mount` or `mountHidden`). */
  isOpen(panelId: string): boolean {
    return opened.has(panelId);
  },

  /** What the panel header shows: the page's `<title>`, else its host without `www.`, else null (not loaded yet). */
  title(panelId: string): string | null {
    return state.panels[panelId]?.title || null;
  },

  /** The page's standard metadata (favicon, theme colour, site name, description), or `undefined` until read. */
  meta(panelId: string): PageMeta | undefined {
    return state.panels[panelId]?.meta;
  },

  /** The URL the tab is on now (as far as page-loaded events said), or `null`. */
  currentUrl(panelId: string): string | null {
    const p = state.panels[panelId];
    return p ? p.history[p.current] ?? null : null;
  },

  /**
   * Called by BrowserPanelBody onMount when bounds are first known.
   *
   * `profile` picks the webview's data store; it only applies here, when the
   * webview is created (Rust refuses a different one for an existing tab).
   */
  async mount(
    panelId: string,
    initialUrl: string,
    bounds: { x: number; y: number; w: number; h: number },
    profile?: TabProfile,
  ) {
    const url = normalizeUserUrl(initialUrl);
    if (!state.panels[panelId]) {
      setState('panels', panelId, {
        history: [url], current: 0, title: t('browser.new_tab'), isLoading: true,
      });
    }
    opened.add(panelId);
    // Before the webview exists, so its first page-load already counts as private.
    if (profile?.kind === 'ephemeral') privateTabs.add(panelId);
    lastBounds.set(panelId, bounds);
    hiddenTabs.delete(panelId);
    try {
      await browserTabOpen({ tabId: panelId, url, ...bounds, profile });
    } catch (e) {
      opened.delete(panelId);
      lastBounds.delete(panelId);
      if (state.panels[panelId]) setState('panels', panelId, { isLoading: false, openError: String(e) });
      console.error('[browser] mount failed:', e);
    }
  },

  /**
   * Create the webview now, parked off-screen, for a panel that cannot show it
   * yet.
   *
   * An agent's `open_tab` (Developer mode) waits for the webview to exist, and
   * `BrowserPanelBody` only creates it once its placeholder is on screen and
   * nothing covers it — which can be never within Rust's 15 s while, say, the
   * Settings sheet is open. The body then finds the tab open and only moves it
   * into place (`setBounds`), so the page is not loaded twice.
   */
  async mountHidden(
    panelId: string,
    initialUrl: string,
    size: { w: number; h: number } = { w: 900, h: 600 },
    profile?: TabProfile,
  ) {
    if (opened.has(panelId)) return;
    await browserStore.mount(panelId, initialUrl, { x: OFF_SCREEN, y: OFF_SCREEN, w: size.w, h: size.h }, profile);
  },

  /** Move/show the tab. Skipped when Rust already has exactly this frame. */
  async setBounds(panelId: string, bounds: Bounds, holes?: Bounds[]) {
    if (!state.panels[panelId]) return;
    // The page lives in its own window (#165): the canvas does not place it.
    if (isDetached(panelId)) return;
    const last = lastBounds.get(panelId);
    if (last && sameBounds(last, bounds) && !hiddenTabs.has(panelId)) return;
    lastBounds.set(panelId, bounds);
    hiddenTabs.delete(panelId);
    await browserTabSetBounds({ tabId: panelId, ...bounds, ...(holes ? { holes } : {}) }).catch((e) => {
      // Forget it so the next sync sends the frame again.
      lastBounds.delete(panelId);
      console.warn('[browser] set bounds failed:', e);
    });
  },

  async navigate(panelId: string, rawUrl: string) {
    const url = normalizeUserUrl(rawUrl);
    const p = state.panels[panelId];
    if (!p) return;
    const before = { history: p.history, current: p.current };
    const pushed = before.current + 1;
    setState('panels', panelId, (prev) => ({
      ...prev,
      history: [...prev.history.slice(0, prev.current + 1), url],
      current: pushed,
      isLoading: true,
      error: undefined,
      failedUrl: undefined,
    }));
    await navigateOrFail(panelId, url, () => {
      // Roll the push back, unless a page-loaded event has moved on already.
      const now = state.panels[panelId];
      if (now && now.current === pushed && now.history.length === pushed + 1) {
        setState('panels', panelId, { history: before.history, current: before.current });
      }
    });
  },

  /** Try the navigation that failed again. */
  async retry(panelId: string) {
    const url = state.panels[panelId]?.failedUrl;
    if (!url) return;
    await browserStore.navigate(panelId, url);
  },

  async back(panelId: string) {
    const p = state.panels[panelId];
    if (!p || p.current <= 0) return;
    const from = p.current;
    setState('panels', panelId, { current: from - 1, isLoading: true, error: undefined, failedUrl: undefined });
    await navigateOrFail(panelId, p.history[from - 1], () => setState('panels', panelId, 'current', from));
  },

  async forward(panelId: string) {
    const p = state.panels[panelId];
    if (!p || p.current >= p.history.length - 1) return;
    const from = p.current;
    setState('panels', panelId, { current: from + 1, isLoading: true, error: undefined, failedUrl: undefined });
    await navigateOrFail(panelId, p.history[from + 1], () => setState('panels', panelId, 'current', from));
  },

  async reload(panelId: string) {
    const p = state.panels[panelId];
    if (!p) return;
    setState('panels', panelId, { isLoading: true, error: undefined, failedUrl: undefined });
    await navigateOrFail(panelId, p.history[p.current]);
  },

  /**
   * Bypass the cache. The loading flag is left alone: whether WebKit's
   * cache-bypassing reload raises `browser:page-loaded` has not been checked,
   * and a spinner nothing settles is worse than none.
   */
  async hardReload(panelId: string): Promise<void> {
    await browserTabHardReload(panelId);
  },

  /**
   * Clear the tab's site data in its own jar and reload it. Rejects with
   * Rust's message (a non-web page has no site data, for one).
   */
  async clearSiteData(panelId: string, kinds: SiteDataKind[]): Promise<ClearSiteDataResult> {
    return browserTabClearSiteData(panelId, kinds, true);
  },

  async toggleDevtools(panelId: string) {
    await browserTabToggleDevtools(panelId).catch((e) => console.warn('[browser] devtools toggle failed:', e));
  },

  /**
   * Forget the frame Rust is believed to have, so the next `setBounds` sends it
   * even if it is the same one. For a tab that came back from its own window
   * (#165): it is parked, whatever the canvas last sent.
   */
  forgetBounds(panelId: string) {
    lastBounds.delete(panelId);
    hiddenTabs.delete(panelId);
  },

  /** Park the tab off-screen. Skipped when it is already hidden. */
  async hide(panelId: string) {
    if (isDetached(panelId) || hiddenTabs.has(panelId)) return;
    hiddenTabs.add(panelId);
    await browserTabHide(panelId).catch((e) => {
      hiddenTabs.delete(panelId);
      console.warn('[browser] hide failed:', e);
    });
  },

  async close(panelId: string) {
    opened.delete(panelId);
    privateTabs.delete(panelId);
    lastBounds.delete(panelId);
    hiddenTabs.delete(panelId);
    await browserTabClose(panelId).catch(() => {});
    setState('panels', (prev) => {
      const next = { ...prev };
      delete next[panelId];
      return next;
    });
  },
};

// Listen to Rust page-loaded events to update panel state.
//
// The webview can navigate for several reasons:
//  1. Our own .navigate(url)/back/forward/reload — history was already updated
//     on our side; the loaded URL should match history[current].
//  2. Server-side redirect (https → www., etc.) — same intent, different final
//     URL; replace history[current] with the actual loaded URL.
//  3. User clicked a link inside the page — push a new entry, current++.
//  4. Site triggered a back/forward via JS (rare) — adjust current.
function urlsEqual(a: string, b: string): boolean {
  if (a === b) return true;
  // Normalize trailing slash and trailing # so example.com/ === example.com
  const norm = (u: string) => u.replace(/[#/]+$/, '');
  return norm(a) === norm(b);
}

// The page's <title>, read by Rust after a load. An empty one leaves the host the load already put there.
listen<{ tab_id: string; title: string }>('browser:page-title', (event) => {
  const { tab_id, title } = event.payload;
  const clean = typeof title === 'string' ? title.trim() : '';
  if (!clean || !state.panels[tab_id]) return;
  setState('panels', tab_id, 'title', clean);
}).catch(() => {});

function hostOf(url: string | null | undefined): string {
  try {
    return url ? new URL(url).host : '';
  } catch {
    return '';
  }
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const orNull = (v: unknown, max: number): string | null => str(v, max) || null;

// The page's standard metadata (Rust: `commands/page_meta.rs`), after the title. Rust already sanitised it; the
// favicon is still required to be a data: image here, so nothing else can reach an <img src>.
listen<Record<string, unknown>>('browser:page-meta', (event) => {
  const p = event.payload;
  const tabId = str(p.tab_id, 200);
  if (!tabId || !state.panels[tabId]) return;
  const url = str(p.url, 2048);
  // A late answer for the page the tab just left.
  if (!url || hostOf(url) !== hostOf(browserStore.currentUrl(tabId))) return;
  const favicon = orNull(p.favicon, 200_000);
  const meta: PageMeta = {
    url,
    favicon: favicon && /^data:image\/(png|x-icon|jpeg|gif|webp);base64,/.test(favicon) ? favicon : null,
    themeColor: orNull(p.theme_color, 48),
    siteName: str(p.site_name, 80),
    description: str(p.description, 300),
    ogTitle: str(p.og_title, 160),
    ogImage: orNull(p.og_image, 2048),
    ogType: str(p.og_type, 40),
    canonical: orNull(p.canonical, 2048),
    lang: str(p.lang, 35),
  };
  setState('panels', tabId, 'meta', meta);
}).catch(() => {});

listen<{ tab_id: string; url: string }>('browser:page-loaded', (event) => {
  const { tab_id, url } = event.payload;
  // The "Por navegador" family of the Conectores menu is this list, and this is
  // the only event that proves a site was really opened — it fires on what the
  // webview rendered, not on what was asked for. Recorded before the panel
  // guard below because a load is a load whether or not we still track the
  // panel it happened in.
  // A private (ephemeral) tab leaves no trace: its sites never reach the list,
  // which is persisted in localStorage (#213).
  if (!privateTabs.has(tab_id)) recordSiteVisit(url);
  if (!state.panels[tab_id]) return;
  // Another site: its predecessor's icon must not linger while the new metadata is read.
  if (hostOf(state.panels[tab_id]!.meta?.url) !== hostOf(url)) setState('panels', tab_id, 'meta', undefined);
  setState('panels', tab_id, (prev) => {
    let { history, current } = prev;

    if (urlsEqual(history[current], url)) {
      // Case 1 — exact match. Keep history as-is, just normalize the entry to
      // the canonical loaded URL (trailing slash etc.) so the address bar
      // displays what the browser actually rendered.
      if (history[current] !== url) {
        history = [...history.slice(0, current), url, ...history.slice(current + 1)];
      }
    } else if (current > 0 && urlsEqual(history[current - 1], url)) {
      // Case 4a — site went back via JS
      current = current - 1;
    } else if (current < history.length - 1 && urlsEqual(history[current + 1], url)) {
      // Case 4b — site went forward via JS
      current = current + 1;
    } else {
      // Case 2/3 — fresh navigation. Decide between redirect and link-click.
      // Heuristic: if the previous-current entry was a "stub" (the user just
      // typed it and hasn't loaded yet because isLoading was true), this is a
      // server-side redirect → replace. Otherwise it's a real link click → push.
      // We approximate "stub" by looking at the panel's prior isLoading state:
      // if isLoading was true AND we have one entry that hasn't fired
      // page-loaded yet, treat as redirect. In practice the user-typed URL
      // tends to differ from the redirected one only by host/scheme, so we
      // only treat as redirect when the host stays the same.
      let isRedirect = false;
      try {
        const a = new URL(history[current]);
        const b = new URL(url);
        if (prev.isLoading && a.host === b.host) {
          isRedirect = true;
        }
      } catch {}
      if (isRedirect) {
        history = [...history.slice(0, current), url, ...history.slice(current + 1)];
      } else {
        // Push new entry; truncate forward history if any
        history = [...history.slice(0, current + 1), url];
        current = history.length - 1;
      }
    }

    let title = prev.title;
    try { title = new URL(url).hostname.replace(/^www\./, ''); } catch {}
    return { ...prev, isLoading: false, history, current, title, error: undefined, failedUrl: undefined };
  });
}).catch(() => {});
