// @vitest-environment jsdom
/**
 * The Mini TV is reachable from a link, and the card is not decoration.
 *
 * `link-router.test.ts` exists because "Astral decided to read the page and
 * then opened a browser panel" is indistinguishable from a wrong decision when
 * you are looking at the screen. The same argument applies with more force to a
 * fourth destination added to that switch: a chooser card that resolves to
 * nothing is exactly the "built, tested, unreachable" failure this project
 * keeps a count of, and it is invisible in every other test.
 *
 * So: the action reaches the store, the store has the video, and the two
 * destinations it must not have gone to were not called.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const openExternal = vi.hoisted(() => vi.fn());
const spawnBrowserPanel = vi.hoisted(() => vi.fn());

vi.mock('@astral/uadp-renderer', () => ({ openExternal }));
vi.mock('../store/data', () => ({ dataStore: { spawnBrowserPanel } }));

import { performLinkAction } from './link-router';
import { isPlayableLink } from './minitv-source';
import { minitvChannel, resetMiniTvForTests } from '../store/minitv';
import { preferenceForChoice } from './link-open';

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const ARTICLE_URL = 'https://example.com/news/a-story';

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1546);
  vi.stubGlobal('innerHeight', 836);
  localStorage.clear();
  resetMiniTvForTests({ width: 1226, height: 656 });
  openExternal.mockClear();
  spawnBrowserPanel.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('choosing the Mini TV from the link chooser', () => {
  it('opens the video, and opens nothing else', () => {
    performLinkAction('minitv', { url: VIDEO_URL, title: 'A video' });

    expect(minitvChannel()?.source).toMatchObject({
      kind: 'embed',
      // The provider slug, which is what the player keys its embed table on.
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      title: 'A video',
    });
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('carries the page through, for the window’s escape hatches', () => {
    // Every state the player can fail into needs an escape that is not
    // "nothing happens", and "open it where it lives" is the only one that
    // always exists. An `EmbedSource` carries no URL at all — the player builds
    // the embed URL from the provider table Rust serves — so the channel has to.
    performLinkAction('minitv', { url: VIDEO_URL, title: 'A video' });
    expect(minitvChannel()?.pageUrl).toBe(VIDEO_URL);
  });

  it('falls back to a browser panel when the URL turns out not to be video', () => {
    // Recognition is re-run inside `performLinkAction` rather than trusted from
    // the caller, because this is the one place an action becomes a thing that
    // happens. Showing the user the page they clicked beats a black frame.
    performLinkAction('minitv', { url: ARTICLE_URL });

    expect(minitvChannel()).toBeNull();
    expect(spawnBrowserPanel).toHaveBeenCalledWith(ARTICLE_URL);
  });

  it('does nothing at all for an empty URL', () => {
    performLinkAction('minitv', { url: '' });
    expect(minitvChannel()).toBeNull();
    expect(spawnBrowserPanel).not.toHaveBeenCalled();
  });
});

describe('the card is only offered when it can work', () => {
  it('agrees with the predicate the chooser uses', () => {
    expect(isPlayableLink(VIDEO_URL)).toBe(true);
    expect(isPlayableLink(ARTICLE_URL)).toBe(false);
  });
});

describe('it is never a remembered preference', () => {
  it('cannot be stored, because most links are not video', () => {
    // `LinkPreference` has three members and `minitv` is deliberately not one.
    // A preference that silently falls through to `browse` for the vast
    // majority of links is a preference whose name describes almost nothing it
    // does.
    expect(preferenceForChoice('minitv')).toBeNull();
  });
});
