/**
 * The sites the user has actually opened in Astral's own browser.
 *
 * ## Why this list is the "Por navegador" family, and why it is not a list of brands
 *
 * Most of the web speaks no UADP and has no embed, and that is where the
 * trigger for the Conectores menu lives: to watch something on Crunchyroll the
 * user had to be *told* to press ⌘L and type a domain. A capability that has to
 * be explained does not exist in the product.
 *
 * The tempting fix is a curated grid of logos — Crunchyroll, Netflix, Spotify —
 * and it would be a lie. Astral has no connector for any of them. What it has
 * is `browser_tab_open`, which opens **any** URL as a child WKWebView with an
 * honest Safari user agent and no allow-list, in which the user signs in
 * themselves. A menu row per brand would claim an integration that does not
 * exist; a menu row per site the user has already opened claims only what
 * happened. Crunchyroll appears in this list the first time they open it, which
 * is honest and is also exactly what was asked for.
 *
 * ## Why a new store rather than reusing one
 *
 * Neither existing store keeps this. `store/browser.ts` keeps per-panel history
 * and deletes it on close; `store/data.ts` persists `kind: 'browser'` panels,
 * but only the ones still **open** — close the panel and the site is gone. So
 * "sites I have opened" had nowhere to be read from, and the shortest honest
 * path was to write it down where it already becomes known.
 *
 * ## Keyed by host, on purpose
 *
 * One row per site, not per page. `normalizeUserUrl` turns a typed phrase into
 * a search results URL (`…/search?q=…`), so a URL-keyed list would fill with one row per
 * search and bury the four sites the user actually uses. The host is the
 * connector; the last URL is remembered so that reopening lands where they were.
 */

import { createSignal } from 'solid-js';

const LS_KEY = 'astral:session:visited-sites';

/**
 * How many sites to remember.
 *
 * A menu is read, not scrolled through: past a few dozen rows the list stops
 * being a list of the user's connectors and becomes browser history, which is a
 * different feature with a different UI. Oldest-first eviction.
 */
export const MAX_VISITED_SITES = 40;

export interface VisitedSite {
  /** `crunchyroll.com` — the key, `www.` removed. */
  host: string;
  /** The last URL loaded on this host, so reopening lands where they were. */
  url: string;
  /** Epoch ms of the most recent load. */
  lastOpenedAt: number;
  /** How many times a page on this host has loaded. */
  visits: number;
}

/* ────────────────────────────────────────────────────────────────────
 * Reading and writing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Parse whatever is in localStorage, discarding anything unusable.
 *
 * Defensive per-entry rather than all-or-nothing: one corrupt row should not
 * cost the user their whole list, and this data has no other home to be
 * recovered from.
 */
export function parseVisitedSites(raw: unknown): VisitedSite[] {
  if (!Array.isArray(raw)) return [];
  const out: VisitedSite[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const host = typeof row.host === 'string' ? row.host.trim().toLowerCase() : '';
    const url = typeof row.url === 'string' ? row.url.trim() : '';
    if (!host || !url || seen.has(host)) continue;
    seen.add(host);
    const at = typeof row.lastOpenedAt === 'number' && Number.isFinite(row.lastOpenedAt)
      ? row.lastOpenedAt
      : 0;
    const visits = typeof row.visits === 'number' && Number.isFinite(row.visits) && row.visits > 0
      ? Math.round(row.visits)
      : 1;
    out.push({ host, url, lastOpenedAt: at, visits });
  }
  return sortSites(out).slice(0, MAX_VISITED_SITES);
}

/** Most recently opened first. The order the menu shows them in. */
function sortSites(sites: VisitedSite[]): VisitedSite[] {
  return [...sites].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

function read(): VisitedSite[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? parseVisitedSites(JSON.parse(raw)) : [];
  } catch {
    // A webview with storage denied still has to browse. An empty list is the
    // correct degradation: the menu says there is nothing here yet and offers
    // the field, which is the same thing it says on a first run.
    return [];
  }
}

function write(sites: VisitedSite[]): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(sites));
  } catch {}
}

const [visitedSites, setVisitedSitesSignal] = createSignal<VisitedSite[]>(read());

export { visitedSites };

/* ────────────────────────────────────────────────────────────────────
 * Recording
 * ──────────────────────────────────────────────────────────────────── */

/** `example.com`, or `''` for anything that is not an http(s) URL. */
export function siteHost(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Fold one page load into the list.
 *
 * Exported pure so the eviction and de-duplication can be tested without a DOM
 * or a clock. `now` is a parameter for the same reason.
 */
export function withVisit(
  sites: readonly VisitedSite[],
  url: string,
  now: number,
): VisitedSite[] {
  const host = siteHost(url);
  if (!host) return [...sites];
  const existing = sites.find((s) => s.host === host);
  const next: VisitedSite = {
    host,
    url,
    lastOpenedAt: now,
    visits: (existing?.visits ?? 0) + 1,
  };
  const rest = sites.filter((s) => s.host !== host);
  return sortSites([next, ...rest]).slice(0, MAX_VISITED_SITES);
}

/**
 * Record that a page on this host loaded.
 *
 * Called from the one place that knows it really happened: the
 * `browser:page-loaded` listener in `store/browser.ts`, which fires on what the
 * webview actually rendered. Recording at *navigate* time instead would list
 * sites that failed to load, and a connector row for a domain that never
 * answered is precisely the "looked live, did nothing" failure this menu is
 * meant to remove.
 */
export function recordSiteVisit(url: string): void {
  const host = siteHost(url);
  if (!host) return;
  setVisitedSitesSignal((prev) => {
    const next = withVisit(prev, url, Date.now());
    write(next);
    return next;
  });
}

/** Drop one site from the list. The menu's per-row remove. */
export function forgetSite(host: string): void {
  setVisitedSitesSignal((prev) => {
    const next = prev.filter((s) => s.host !== host);
    write(next);
    return next;
  });
}

/** Test seam. */
export function resetVisitedSitesForTests(): void {
  setVisitedSitesSignal([]);
  try {
    localStorage.removeItem(LS_KEY);
  } catch {}
}
