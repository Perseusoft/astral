/**
 * The "Por navegador" family, and the one thing that fills it.
 *
 * The list is the family: with nothing recording visits, the fourth section of
 * the Conectores menu is permanently empty and the user is back to being told
 * "press ⌘L and type the domain" — the exact failure the menu was built to
 * remove. So the recording call site is asserted here too, not just the
 * arithmetic, because a store with no writer is the "built, tested,
 * unreachable" defect in miniature.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_VISITED_SITES,
  parseVisitedSites,
  siteHost,
  withVisit,
  type VisitedSite,
} from './visited-sites';

const here = dirname(fileURLToPath(import.meta.url));

function site(host: string, at: number, visits = 1): VisitedSite {
  return { host, url: `https://${host}/`, lastOpenedAt: at, visits };
}

describe('siteHost', () => {
  it('drops www and lower-cases, so one site is one row', () => {
    expect(siteHost('https://WWW.Crunchyroll.com/series/x')).toBe('crunchyroll.com');
    expect(siteHost('http://example.com')).toBe('example.com');
  });

  /**
   * Only the two schemes a browser panel can be pointed at. A `tauri://` or
   * `about:` URL is Astral's own chrome, not a site the user connected to, and
   * a row for one would be meaningless.
   */
  it('refuses anything that is not http(s)', () => {
    expect(siteHost('tauri://localhost/index.html')).toBe('');
    expect(siteHost('file:///Users/x/clip.mp4')).toBe('');
    expect(siteHost('about:blank')).toBe('');
    expect(siteHost('not a url')).toBe('');
    expect(siteHost('')).toBe('');
  });
});

describe('withVisit', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {}
  });

  it('adds a site, most recent first', () => {
    const list = withVisit(withVisit([], 'https://a.com/', 1), 'https://b.com/', 2);
    expect(list.map((s) => s.host)).toEqual(['b.com', 'a.com']);
  });

  /**
   * Keyed by host, not by URL. `normalizeUserUrl` turns a typed phrase into
   * `google.com/search?q=…`, so a URL-keyed list would fill with one row per
   * search and bury the four sites the user actually uses.
   */
  it('folds repeat visits into one row and counts them', () => {
    let list: VisitedSite[] = [];
    list = withVisit(list, 'https://crunchyroll.com/', 1);
    list = withVisit(list, 'https://www.crunchyroll.com/series/one', 2);
    list = withVisit(list, 'https://crunchyroll.com/watch/two', 3);
    expect(list).toHaveLength(1);
    expect(list[0]?.visits).toBe(3);
    // The last URL is kept, so reopening lands where they were.
    expect(list[0]?.url).toBe('https://crunchyroll.com/watch/two');
  });

  it('ignores a URL it cannot make a host of, rather than storing a blank row', () => {
    expect(withVisit([], 'about:blank', 1)).toEqual([]);
    expect(withVisit([site('a.com', 1)], 'file:///x', 2)).toHaveLength(1);
  });

  it('evicts the oldest past the cap', () => {
    let list: VisitedSite[] = [];
    for (let i = 0; i < MAX_VISITED_SITES + 5; i++) {
      list = withVisit(list, `https://site-${i}.com/`, i + 1);
    }
    expect(list).toHaveLength(MAX_VISITED_SITES);
    expect(list[0]?.host).toBe(`site-${MAX_VISITED_SITES + 4}.com`);
    expect(list.map((s) => s.host)).not.toContain('site-0.com');
  });

  it('does not mutate the list it was given', () => {
    const before = [site('a.com', 1)];
    withVisit(before, 'https://b.com/', 2);
    expect(before).toHaveLength(1);
  });
});

describe('parseVisitedSites', () => {
  /**
   * Per-entry tolerance rather than all-or-nothing: this data has no other home
   * to be recovered from, so one corrupt row must not cost the user their whole
   * list.
   */
  it('keeps the good rows and drops the unusable ones', () => {
    const parsed = parseVisitedSites([
      { host: 'a.com', url: 'https://a.com/', lastOpenedAt: 2, visits: 3 },
      { host: '', url: 'https://b.com/' },
      { url: 'https://c.com/' },
      null,
      'nonsense',
      { host: 'd.com', url: 'https://d.com/', lastOpenedAt: 9 },
    ]);
    expect(parsed.map((s) => s.host)).toEqual(['d.com', 'a.com']);
    expect(parsed[1]?.visits).toBe(3);
  });

  it('de-duplicates a host that was written twice', () => {
    const parsed = parseVisitedSites([
      { host: 'a.com', url: 'https://a.com/1', lastOpenedAt: 1 },
      { host: 'a.com', url: 'https://a.com/2', lastOpenedAt: 2 },
    ]);
    expect(parsed).toHaveLength(1);
  });

  it('returns an empty list for anything that is not an array', () => {
    expect(parseVisitedSites(null)).toEqual([]);
    expect(parseVisitedSites({ sites: [] })).toEqual([]);
    expect(parseVisitedSites('[]')).toEqual([]);
  });

  it('honours the cap on the way in, not only on the way out', () => {
    const raw = Array.from({ length: MAX_VISITED_SITES + 10 }, (_, i) => ({
      host: `s${i}.com`,
      url: `https://s${i}.com/`,
      lastOpenedAt: i,
    }));
    expect(parseVisitedSites(raw)).toHaveLength(MAX_VISITED_SITES);
  });
});

describe('something actually records a visit', () => {
  const browserStore = readFileSync(join(here, 'browser.ts'), 'utf8');

  /**
   * `browser:page-loaded` is the only event that proves a site was really
   * opened — it fires on what the webview rendered, not on what was asked for.
   * Recording at navigate time instead would list sites that failed to load,
   * and a connector row for a domain that never answered is precisely the
   * "looked live, did nothing" failure the menu removes.
   */
  it('is called from the page-loaded listener, the one event that proves a load', () => {
    expect(browserStore).toMatch(/import \{ recordSiteVisit \} from '\.\/visited-sites'/);
    const listener = browserStore.slice(browserStore.indexOf("'browser:page-loaded'"));
    expect(listener).toMatch(/recordSiteVisit\(url\)/);
  });

  /**
   * Before the panel guard, because a load is a load whether or not the panel
   * it happened in is still tracked. If `recordSiteVisit` drifts below the
   * early `return`, visits stop being recorded for any panel the store has
   * forgotten — a silent hole in the list.
   */
  it('is called before the early return that skips untracked panels', () => {
    const listener = browserStore.slice(browserStore.indexOf("'browser:page-loaded'"));
    const record = listener.indexOf('recordSiteVisit(url)');
    const guard = listener.indexOf('if (!state.panels[tab_id]) return;');
    expect(record).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(-1);
    expect(record).toBeLessThan(guard);
  });
});
