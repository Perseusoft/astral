// @vitest-environment jsdom
/**
 * The handoff between a component and the host app.
 *
 * `requestOpenLink` is a seam, not a decision, and a seam has exactly three
 * ways to be wrong — all three of them silent, which is why they are worth a
 * test:
 *
 *  1. It stops judging the URL. This is still the last point before a string
 *     from untrusted service JSON can reach the OS handler, because one of the
 *     four things the host can do with it is hand it to the OS.
 *  2. It stops telling the host. A missing or renamed event means every link in
 *     the app quietly resumes opening in Safari — the behaviour the whole
 *     change exists to end, restored with no error anywhere.
 *  3. It stops falling back. Nothing listens in the playground or in a plain
 *     Vite page, and a link that is a dead card there is a regression nobody
 *     would attribute to this file.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPEN_LINK_EVENT, requestOpenLink, type OpenLinkRequest } from './astral-chrome';

/** Stand in for the host app: cancel the event and record what it was told. */
function withHost(): { seen: OpenLinkRequest[]; detach: () => void } {
  const seen: OpenLinkRequest[] = [];
  const handler = (e: Event) => {
    seen.push((e as CustomEvent<OpenLinkRequest>).detail);
    e.preventDefault();
  };
  window.addEventListener(OPEN_LINK_EVENT, handler);
  return { seen, detach: () => window.removeEventListener(OPEN_LINK_EVENT, handler) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('requestOpenLink — the scheme gate still runs first', () => {
  it('refuses a scheme that would reach another application, and never tells the host', async () => {
    const host = withHost();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://server/share']) {
        expect(await requestOpenLink({ url }), url).toBe('scheme');
      }
      // Not "the host decided not to open it" — the host was never asked. A
      // refused URL must not reach a surface that can offer to open it.
      expect(host.seen).toEqual([]);
    } finally {
      host.detach();
    }
  });

  it('refuses an empty or unparseable URL', async () => {
    const host = withHost();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await requestOpenLink({ url: '' })).toBe('empty');
      expect(await requestOpenLink({ url: '/uadp/v1/pages/manifesto' })).toBe('unparseable');
      expect(host.seen).toEqual([]);
    } finally {
      host.detach();
    }
  });
});

describe('requestOpenLink — what the host is told', () => {
  it('passes the URL, the metadata and the modifiers through verbatim', async () => {
    const host = withHost();
    try {
      await requestOpenLink({
        url: 'https://example.com/a',
        title: 'A page',
        domain: 'example.com',
        favicon: 'https://example.com/f.ico',
        readable: true,
        modifiers: { altKey: true, metaKey: false, ctrlKey: false, shiftKey: true },
      });
      expect(host.seen).toHaveLength(1);
      expect(host.seen[0]).toMatchObject({
        url: 'https://example.com/a',
        title: 'A page',
        domain: 'example.com',
        readable: true,
        modifiers: { altKey: true, shiftKey: true },
      });
    } finally {
      host.detach();
    }
  });

  it('defaults `readable` to true, because most links in a UADP object are pages', async () => {
    const host = withHost();
    try {
      await requestOpenLink({ url: 'https://example.com/a' });
      expect(host.seen[0]?.readable).toBe(true);
    } finally {
      host.detach();
    }
  });

  it('lets a caller say there is nothing to read, and does not overwrite it', async () => {
    const host = withHost();
    try {
      await requestOpenLink({ url: 'https://example.com/app', readable: false });
      expect(host.seen[0]?.readable).toBe(false);
    } finally {
      host.detach();
    }
  });

  it('returns null — no refusal — once a host has taken the link', async () => {
    const host = withHost();
    try {
      expect(await requestOpenLink({ url: 'https://example.com/a' })).toBeNull();
    } finally {
      host.detach();
    }
  });
});

describe('requestOpenLink — no host listening', () => {
  it('falls back to opening the URL, so a playground link is not a dead card', async () => {
    // Nothing cancels the event here, which is the "I am on my own" signal.
    // Outside Tauri the opener import fails and `openExternal` lands on
    // `window.open`, so that is what this observes.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(await requestOpenLink({ url: 'https://example.com/a' })).toBeNull();
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
  });

  it('a host that listens WITHOUT cancelling is treated as not handling it', async () => {
    // Deliberate: "I heard about it" is not "I am dealing with it", and a
    // listener that forgot `preventDefault` must not swallow the link.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const handler = () => {};
    window.addEventListener(OPEN_LINK_EVENT, handler);
    try {
      await requestOpenLink({ url: 'https://example.com/a' });
      expect(open).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(OPEN_LINK_EVENT, handler);
    }
  });
});
