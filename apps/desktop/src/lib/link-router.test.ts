// @vitest-environment jsdom
/**
 * The wiring: a resolved action actually reaching the thing that performs it.
 *
 * `link-open.test.ts` proves the decision is right. This proves the decision is
 * *connected* — which is a separate failure and a quieter one. "Astral decided
 * to read the page and then opened a browser panel" is indistinguishable from a
 * wrong decision when you are looking at the screen, and the three destinations
 * are three different subsystems (a DOM event the deriver listens for, a store
 * call that spawns a native webview, and the renderer's OS opener).
 *
 * The three performers are mocked, so what is asserted is exactly the thing a
 * mock can honestly assert: that the right one was called, once, with the right
 * URL, and that the other two were not. In particular every assertion that
 * `openExternal` was NOT called is a direct statement of the behaviour this
 * whole change exists to produce.
 *
 * What is NOT covered here: the chooser's rendering, its focus handling, and
 * whether it is visible above a native browser panel. See the note in
 * `link-open.test.ts` and the report.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openExternal = vi.hoisted(() => vi.fn());
const spawnBrowserPanel = vi.hoisted(() => vi.fn());

vi.mock('@astral/uadp-renderer', () => ({ openExternal }));
vi.mock('../store/data', () => ({ dataStore: { spawnBrowserPanel } }));

import { routeLink } from './link-router';
import { dismissLink, pendingLink, setLinkPreference } from '../store/link-open';
import type { LinkPreference } from './link-open';

const URL_A = 'https://example.com/a';

/** Every `astral:read-agentic` the router fired. */
let reads: any[] = [];
const onRead = (e: Event) => reads.push((e as CustomEvent).detail);

beforeEach(() => {
  reads = [];
  window.addEventListener('astral:read-agentic', onRead);
  setLinkPreference('ask');
});

afterEach(() => {
  window.removeEventListener('astral:read-agentic', onRead);
  openExternal.mockClear();
  spawnBrowserPanel.mockClear();
  // Leave no dialog standing between tests — the store is module-level, so a
  // chooser raised in one test is still up in the next one.
  dismissLink();
});

function withPreference(p: LinkPreference, fn: () => void): void {
  setLinkPreference(p);
  fn();
}

describe('routeLink — a plain click never reaches the operating system', () => {
  it('under every preference, for a readable link', () => {
    for (const p of ['ask', 'read', 'browse'] as const) {
      withPreference(p, () => {
        routeLink({ url: URL_A, readable: true });
      });
    }
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('under every preference, for an unreadable link', () => {
    for (const p of ['ask', 'read', 'browse'] as const) {
      withPreference(p, () => {
        routeLink({ url: URL_A, readable: false });
      });
    }
    expect(openExternal).not.toHaveBeenCalled();
  });
});

describe('routeLink — each destination is wired to its own subsystem', () => {
  it('`read` fires the deriver and nothing else', () => {
    withPreference('read', () => {
      expect(routeLink({ url: URL_A, title: 'A', domain: 'example.com' })).toBe('read');
    });
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ url: URL_A, title: 'A', domain: 'example.com' });
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('`read` fills in the domain and favicon when the card had neither', () => {
    withPreference('read', () => {
      routeLink({ url: 'https://www.example.com/deep/path' });
    });
    // The deriver's panel header shows these, so a missing domain is a blank
    // badge rather than a crash — which is why they are derived, not required.
    expect(reads[0].domain).toBe('example.com');
    expect(reads[0].favicon).toContain('example.com');
  });

  it('`browse` spawns an Astral browser panel and nothing else', () => {
    withPreference('browse', () => {
      expect(routeLink({ url: URL_A })).toBe('browse');
    });
    expect(spawnBrowserPanel).toHaveBeenCalledOnce();
    expect(spawnBrowserPanel).toHaveBeenCalledWith(URL_A);
    expect(reads).toHaveLength(0);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('`external` is reached by Alt-click, and only by that', () => {
    withPreference('read', () => {
      expect(routeLink({ url: URL_A, modifiers: { altKey: true } })).toBe('external');
    });
    expect(openExternal).toHaveBeenCalledOnce();
    expect(openExternal).toHaveBeenCalledWith(URL_A);
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
    expect(reads).toHaveLength(0);
  });

  it('Cmd-click browses without asking, even while the preference is Ask', () => {
    withPreference('ask', () => {
      expect(routeLink({ url: URL_A, modifiers: { metaKey: true } })).toBe('browse');
    });
    expect(spawnBrowserPanel).toHaveBeenCalledOnce();
    expect(spawnBrowserPanel).toHaveBeenCalledWith(URL_A);
    expect(pendingLink()).toBeNull();
  });
});

describe('routeLink — the chooser', () => {
  it('is raised, and nothing is performed until the user answers', () => {
    withPreference('ask', () => {
      expect(routeLink({ url: URL_A, title: 'A', domain: 'example.com', readable: true })).toBe(
        'ask',
      );
    });
    expect(pendingLink()).toMatchObject({ url: URL_A, title: 'A', readable: true });
    // The whole point of asking: nothing has happened yet.
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
    expect(reads).toHaveLength(0);
  });

  it('carries `readable: false` through, so the read card can be withheld', () => {
    withPreference('ask', () => {
      routeLink({ url: URL_A, readable: false, modifiers: { shiftKey: true } });
    });
    expect(pendingLink()?.readable).toBe(false);
  });

  it('is not raised for an unreadable link on a plain click', () => {
    withPreference('ask', () => {
      expect(routeLink({ url: URL_A, readable: false })).toBe('browse');
    });
    expect(pendingLink()).toBeNull();
    expect(spawnBrowserPanel).toHaveBeenCalledOnce();
  });

  it('Shift-click re-raises it over a remembered preference', () => {
    withPreference('browse', () => {
      expect(routeLink({ url: URL_A, modifiers: { shiftKey: true } })).toBe('ask');
    });
    expect(pendingLink()?.url).toBe(URL_A);
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
  });
});

describe('routeLink — an empty URL does nothing at all', () => {
  it('no panel, no event, no opener', () => {
    withPreference('browse', () => {
      routeLink({ url: '' });
    });
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
    expect(reads).toHaveLength(0);
  });
});
