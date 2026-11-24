import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEARCH_ENGINE,
  SEARCH_ENGINES,
  SEARCH_ENGINE_IDS,
  buildSearchUrl,
  resolveSearchEngine,
  searchHomeUrl,
} from './search-engines';
import { moveActive, worthSuggesting } from './search-suggest-nav';

describe('search engine URLs', () => {
  it('builds the plain results URL of every engine', () => {
    expect(buildSearchUrl('duckduckgo', 'rust lang')).toBe('https://duckduckgo.com/?q=rust%20lang');
    expect(buildSearchUrl('google', 'x')).toBe('https://www.google.com/search?q=x');
    expect(buildSearchUrl('ecosia', 'x')).toBe('https://www.ecosia.org/search?q=x');
    expect(buildSearchUrl('qwant', 'x')).toBe('https://www.qwant.com/?q=x');
    expect(buildSearchUrl('bing', 'x')).toBe('https://www.bing.com/search?q=x');
    expect(buildSearchUrl('youtube', 'x')).toBe('https://www.youtube.com/results?search_query=x');
    expect(buildSearchUrl('mdn', 'x')).toBe('https://developer.mozilla.org/search?q=x');
  });

  it('url-encodes the text so it cannot add parameters or break out', () => {
    const url = buildSearchUrl('duckduckgo', 'a&b=c#d?e/f é');
    expect(url).toBe('https://duckduckgo.com/?q=a%26b%3Dc%23d%3Fe%2Ff%20%C3%A9');
    expect(new URL(url).searchParams.get('q')).toBe('a&b=c#d?e/f é');
    expect([...new URL(url).searchParams.keys()]).toEqual(['q']);
  });

  it('uses the UI language for Wikipedia and falls back to en', () => {
    expect(buildSearchUrl('wikipedia', 'luna', 'es')).toBe('https://es.wikipedia.org/wiki/Special:Search?search=luna');
    expect(buildSearchUrl('wikipedia', 'luna', 'en')).toBe('https://en.wikipedia.org/wiki/Special:Search?search=luna');
    for (const bad of ['', 'EN', 'en.evil.test', 'es/x', 'xx-yy']) {
      expect(new URL(buildSearchUrl('wikipedia', 'luna', bad)).host).toBe('en.wikipedia.org');
    }
    expect(searchHomeUrl('wikipedia', 'es')).toBe('https://es.wikipedia.org/');
  });

  it('carries no partner or tracking parameter in any template or home', () => {
    const forbidden = ['client', 't', 'pc', 'form', 'tt', 'campid'];
    for (const id of SEARCH_ENGINE_IDS) {
      for (const raw of [SEARCH_ENGINES[id].template, SEARCH_ENGINES[id].home]) {
        const u = new URL(raw.replace('{lang}', 'en').replace('{q}', 'x'));
        for (const key of forbidden) expect(u.searchParams.has(key), `${id}: ${key}`).toBe(false);
        expect(raw).not.toMatch(/(?:[?&])(client|t|pc|form|tt|campid)=/);
        expect(u.protocol).toBe('https:');
        if (raw === SEARCH_ENGINES[id].home) expect(u.search, `${id} home`).toBe('');
      }
      // The only query parameter is the search text itself.
      const keys = [...new URL(buildSearchUrl(id, 'x')).searchParams.keys()];
      expect(keys.length).toBeLessThanOrEqual(1);
    }
  });

  it('resolves stored values; unknown ones are the default (DuckDuckGo)', () => {
    expect(SEARCH_ENGINE_IDS).toContain(DEFAULT_SEARCH_ENGINE);
    expect(resolveSearchEngine('bing')).toBe('bing');
    expect(resolveSearchEngine('google')).toBe('google');
    for (const bad of [null, undefined, '', 'altavista', 42, 'BING']) expect(resolveSearchEngine(bad)).toBe(DEFAULT_SEARCH_ENGINE);
  });

  it('marks suggestions only for the two engines Rust supports', () => {
    expect(SEARCH_ENGINE_IDS.filter((id) => SEARCH_ENGINES[id].suggestions)).toEqual(['duckduckgo', 'wikipedia']);
  });
});

describe('suggestion keyboard table', () => {
  it('Down and Up wrap around and start from "none"', () => {
    expect(moveActive(-1, 'ArrowDown', 3)).toBe(0);
    expect(moveActive(2, 'ArrowDown', 3)).toBe(0);
    expect(moveActive(-1, 'ArrowUp', 3)).toBe(2);
    expect(moveActive(0, 'ArrowUp', 3)).toBe(2);
    expect(moveActive(2, 'ArrowUp', 3)).toBe(1);
    expect(moveActive(0, 'ArrowDown', 0)).toBe(-1);
    expect(moveActive(1, 'a', 3)).toBe(1);
  });

  it('never suggests for anything that could be an address, a credential or a local host', () => {
    for (const text of [
      'user:pass@host', 'user:pass@host.com', 'javascript:alert(1)', 'localhost:3000', 'localhost',
      '192.168.1.1:8080', '192.168.1.1', '192.168.1.1/admin', 'about:blank', 'data:text/html,x',
      'me@example.com', 'example.com?token=abc', 'example.com#frag', 'example.com:8080/x', 'host:8080',
      'ftp://x.test', 'file:///etc/hosts',
    ]) expect(worthSuggesting(text), text).toBe(false);
    for (const text of ['how to rust', 'what is 192.168.1.1 used for', 'email me@example.com please', 'rust']) {
      expect(worthSuggesting(text), text).toBe(true);
    }
  });

  it('does not suggest for addresses or very short text', () => {
    expect(worthSuggesting('ru')).toBe(true);
    expect(worthSuggesting('r')).toBe(false);
    expect(worthSuggesting('https://example.com')).toBe(false);
    expect(worthSuggesting('example.com/a')).toBe(false);
    expect(worthSuggesting('how to rust')).toBe(true);
  });
});
