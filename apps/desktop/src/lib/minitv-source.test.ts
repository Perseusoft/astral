/**
 * Which links are offered a Mini TV card, and — the half that matters — which
 * are not.
 *
 * A false positive here is a visible, specific failure: a "Watch in Mini TV"
 * card on a news article, pressed, opening a black frame. That is precisely the
 * "built, tested, unreachable" shape this project keeps a count of, arriving
 * from the other direction — reachable and empty. So most of what is below is
 * negative cases, and each one is a URL somebody would plausibly click.
 */

import { describe, expect, it } from 'vitest';
import { isPlayableLink, playableChannel } from './minitv-source';
import type { EmbedSource, FileSource, HlsSource } from './minitv-player-contract';

/** The embed source a channel carries, for the provider assertions below. */
const embedOf = (url: string): EmbedSource | null => {
  const source = playableChannel(url)?.source;
  return source && source.kind === 'embed' ? source : null;
};
const mediaOf = (url: string): HlsSource | FileSource | null => {
  const source = playableChannel(url)?.source;
  return source && source.kind !== 'embed' ? source : null;
};

describe('YouTube', () => {
  it('reads the id out of all four shapes people paste', () => {
    const shapes = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
    ];
    for (const url of shapes) {
      const source = embedOf(url);
      expect(source?.videoId, url).toBe('dQw4w9WgXcQ');
      expect(source?.kind, url).toBe('embed');
      // The provider SLUG, lowercase. It is the key into the table Rust serves
      // and a path segment on the loopback embed origin, so 'YouTube' here
      // would 404 on an origin nobody is looking at and show a blank frame.
      expect(source?.provider, url).toBe('youtube');
    }
  });

  it('keeps the page it was given alongside the id', () => {
    // The player needs the id — an `EmbedSource` carries no URL, because the
    // provider's embed URL is built by the player from the table Rust serves.
    // The window needs the page, for "open it where it lives". Both, not one.
    const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s';
    expect(embedOf(url)?.videoId).toBe('dQw4w9WgXcQ');
    expect(playableChannel(url)?.pageUrl).toBe(url);
  });

  it('refuses anything that is not eleven characters', () => {
    const notVideos = [
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch?v=waaaaaytoolongtobeanid',
      'https://youtu.be/nope',
      // A channel, a feed and the home page: all pages that contain video and
      // are not a video.
      'https://www.youtube.com/@someone',
      'https://www.youtube.com/c/SomeChannel',
      'https://www.youtube.com/feed/subscriptions',
      'https://www.youtube.com/',
      // A playlist with no `v` is a list of videos, not one.
      'https://www.youtube.com/playlist?list=PLabcdefghij',
    ];
    for (const url of notVideos) {
      expect(playableChannel(url), url).toBeNull();
    }
  });
});

describe('the other providers', () => {
  it('takes a numeric Vimeo id, in either path shape', () => {
    expect(embedOf('https://vimeo.com/123456789')).toMatchObject({
      provider: 'vimeo',
      videoId: '123456789',
      kind: 'embed',
    });
    expect(embedOf('https://player.vimeo.com/video/123456789')?.videoId).toBe('123456789');
  });

  it('refuses a Vimeo profile or channel', () => {
    for (const url of [
      'https://vimeo.com/someuser',
      'https://vimeo.com/channels/staffpicks',
      'https://vimeo.com/upgrade',
      // Too short to be a video id, which is what keeps `/ondemand` style
      // numeric-looking paths out.
      'https://vimeo.com/12345',
    ]) {
      expect(playableChannel(url), url).toBeNull();
    }
  });

  it('takes a Twitch VOD and a bare channel, as two different providers', () => {
    // A VOD id and a channel name share one id space on the provider's side —
    // a Twitch login can be all digits — so the kind cannot be recovered from
    // the id and the registry keeps `twitch` and `twitch_vod` as two rows. The
    // URL shape is what disambiguates, and it is known here and nowhere later.
    expect(embedOf('https://www.twitch.tv/videos/1234567890')).toMatchObject({
      provider: 'twitch_vod',
      videoId: '1234567890',
    });
    expect(embedOf('https://twitch.tv/SomeStreamer')).toMatchObject({
      provider: 'twitch',
      videoId: 'somestreamer',
    });
  });

  it('does not prefix a Twitch VOD id with `v` — Rust does that', () => {
    // The regression this guards is a real one that only showed up when the
    // two branches were read side by side: this side prefixed the id with `v`
    // and `crates/prism/src/video.rs` also adds one in `embed_url()`, giving
    // `?video=vv1234567890`. Rust's `id_patterns` for `twitch_vod` reject a
    // `v`-prefixed id, so the frame was refused before it was built — a blank
    // Mini TV with nothing in the console.
    //
    // Asserted as a property rather than an equality so it keeps holding if
    // the id in the fixture above changes.
    for (const url of [
      'https://www.twitch.tv/videos/1234567890',
      'https://m.twitch.tv/videos/42',
    ]) {
      const id = embedOf(url)?.videoId ?? '';
      expect(id, `${url} should carry a bare numeric id`).toMatch(/^\d+$/);
      expect(id.startsWith('v'), `${url} must not be v-prefixed`).toBe(false);
    }
  });

  it('refuses the Twitch pages that are not channels', () => {
    // The whole reason `TWITCH_NON_CHANNEL` exists: every one of these has the
    // exact shape of a channel URL.
    for (const url of [
      'https://www.twitch.tv/directory',
      'https://www.twitch.tv/settings',
      'https://www.twitch.tv/subscriptions',
      'https://www.twitch.tv/turbo',
      // Two segments and not a VOD — a channel's sub-page, not the stream.
      'https://www.twitch.tv/somestreamer/about',
      'https://www.twitch.tv/directory/game/Chess',
      // `videos` with no id.
      'https://www.twitch.tv/videos/notanumber',
    ]) {
      expect(playableChannel(url), url).toBeNull();
    }
  });

  it('takes Dailymotion in both of its shapes', () => {
    expect(embedOf('https://www.dailymotion.com/video/x8abc12')).toMatchObject({
      provider: 'dailymotion',
      videoId: 'x8abc12',
    });
    expect(embedOf('https://dai.ly/x8abc12')?.videoId).toBe('x8abc12');
  });
});

describe('direct media', () => {
  it('calls an .m3u8 manifest hls and a file a file', () => {
    expect(mediaOf('https://cdn.example.com/stream/master.m3u8')).toMatchObject({
      kind: 'hls',
      url: 'https://cdn.example.com/stream/master.m3u8',
    });
    // The same extension list the player's own `classifySourceUrl` uses,
    // including `.ogg` and the `.m3u` alias. The two lists disagreeing is the
    // only way a card can open a frame that immediately errors.
    for (const ext of ['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov']) {
      expect(mediaOf(`https://cdn.example.com/clip.${ext}`)?.kind, ext).toBe('file');
    }
    expect(mediaOf('https://cdn.example.com/legacy.m3u')?.kind).toBe('hls');
  });

  it('reads the extension off the path and never off the query', () => {
    // A thumbnail service whose query happens to name a video file is a JPEG.
    // Treating it as playable hands the player a source that can only fail.
    expect(playableChannel('https://img.example.com/resize?src=clip.mp4')).toBeNull();
    expect(playableChannel('https://img.example.com/thumb.jpg?from=movie.mp4')).toBeNull();
    // A real media URL with a query is still a real media URL.
    expect(mediaOf('https://cdn.example.com/clip.mp4?token=abc')?.kind).toBe('file');
  });

  it('is case-insensitive about the extension', () => {
    expect(mediaOf('https://cdn.example.com/CLIP.MP4')?.kind).toBe('file');
    expect(mediaOf('https://cdn.example.com/MASTER.M3U8')?.kind).toBe('hls');
  });
});

describe('the things it must never say yes to', () => {
  it('rejects every non-http scheme', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:video/mp4;base64,AAAA',
      'about:blank',
      'blob:https://example.com/abc',
      // Excluded on purpose: a local file arrives through a picker with a
      // permission the user granted, not through a link on a page.
      'file:///Users/someone/movie.mp4',
    ]) {
      expect(playableChannel(url), url).toBeNull();
    }
  });

  it('rejects nonsense without throwing', () => {
    for (const url of ['', '   ', '#', 'not a url', '//example.com/clip.mp4']) {
      expect(playableChannel(url), JSON.stringify(url)).toBeNull();
    }
  });

  it('rejects an ordinary web page', () => {
    for (const url of [
      'https://example.com/news/2026/a-story-about-video',
      'https://en.wikipedia.org/wiki/Picture-in-picture',
      'https://news.ycombinator.com/item?id=1',
    ]) {
      expect(playableChannel(url), url).toBeNull();
    }
  });
});

describe('hints', () => {
  it('carries the card’s own title through, trimmed', () => {
    const source = playableChannel('https://youtu.be/dQw4w9WgXcQ', {
      title: '  Never Gonna Give You Up  ',
    })?.source;
    expect(source?.title).toBe('Never Gonna Give You Up');
  });

  it('puts the poster on direct media, where the player can use it', () => {
    // `EmbedSource` has no poster: the provider's own iframe draws its own
    // still, and a second one underneath would flash on every load.
    const media = playableChannel('https://cdn.example.com/clip.mp4', {
      posterUrl: 'https://img.example.com/thumb.jpg',
    })?.source;
    expect(media && media.kind !== 'embed' ? media.poster : null).toBe(
      'https://img.example.com/thumb.jpg',
    );
  });

  it('omits an absent title rather than sending an empty string', () => {
    // `title?: string` — an empty string IS a title, and the player would
    // render a blank caption row for it instead of falling back to the
    // provider name.
    const source = playableChannel('https://youtu.be/dQw4w9WgXcQ')?.source;
    expect(source && 'title' in source).toBe(false);
    expect(embedOf('https://youtu.be/dQw4w9WgXcQ')?.provider).toBe('youtube');
  });
});

describe('isPlayableLink', () => {
  it('agrees with playableChannel on every input', () => {
    const urls = [
      'https://youtu.be/dQw4w9WgXcQ',
      'https://example.com/article',
      'https://cdn.example.com/a.m3u8',
      'javascript:alert(1)',
      '',
    ];
    for (const url of urls) {
      expect(isPlayableLink(url), url).toBe(playableChannel(url) !== null);
    }
  });
});
