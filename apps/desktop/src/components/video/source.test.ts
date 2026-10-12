import { describe, expect, it } from 'vitest';
import {
  classifySourceUrl,
  isMediaElementSource,
  sameSource,
  sourceSubtitles,
  sourceTitle,
  type MiniTvSource,
} from './source';

describe('classifySourceUrl', () => {
  it('picks HLS for a playlist', () => {
    expect(classifySourceUrl('https://cdn.example/stream/master.m3u8')).toBe('hls');
    expect(classifySourceUrl('https://cdn.example/stream/index.m3u')).toBe('hls');
  });

  it('picks the native path for a progressive file', () => {
    for (const ext of ['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov']) {
      expect(classifySourceUrl(`https://cdn.example/clip.${ext}`), ext).toBe('file');
    }
  });

  /** `…/movie.mp4?token=abc` is still an mp4; the extension is in the path. */
  it('reads past a query string and a fragment', () => {
    expect(classifySourceUrl('https://cdn.example/clip.mp4?token=abc&x=1')).toBe('file');
    expect(classifySourceUrl('https://cdn.example/master.m3u8#t=10')).toBe('hls');
  });

  it('ignores case in the extension', () => {
    expect(classifySourceUrl('https://cdn.example/CLIP.MP4')).toBe('file');
    expect(classifySourceUrl('https://cdn.example/MASTER.M3U8')).toBe('hls');
  });

  it('accepts a relative path, which an app-served asset is', () => {
    expect(classifySourceUrl('/assets/intro.webm')).toBe('file');
    expect(classifySourceUrl('assets/intro.webm?v=2')).toBe('file');
  });

  /**
   * `null` rather than defaulting to `file`: a URL we cannot place produces a
   * black rectangle, and the caller has a better thing to show than that.
   */
  it('refuses rather than guessing', () => {
    expect(classifySourceUrl('https://www.youtube.com/watch?v=aqz-KE-bpKQ')).toBeNull();
    expect(classifySourceUrl('https://example.com/')).toBeNull();
    expect(classifySourceUrl('')).toBeNull();
    expect(classifySourceUrl('   ')).toBeNull();
    expect(classifySourceUrl('not a url at all')).toBeNull();
    expect(classifySourceUrl('mailto:someone@example.com')).toBeNull();
  });
});

describe('isMediaElementSource', () => {
  /**
   * This gates every control in the chrome. An embed gives us an iframe and
   * nothing else — no `currentTime`, no `volume`, no `buffered`, no levels —
   * so rendering a seek bar over it would be a lie.
   */
  it('is false for an embed and true for the two we control', () => {
    expect(isMediaElementSource({ kind: 'embed', provider: 'youtube', videoId: 'x' })).toBe(false);
    expect(isMediaElementSource({ kind: 'hls', url: 'https://e/x.m3u8' })).toBe(true);
    expect(isMediaElementSource({ kind: 'file', url: 'https://e/x.mp4' })).toBe(true);
  });
});

describe('sourceSubtitles', () => {
  it('is always empty for an embed, whose captions are not ours', () => {
    expect(sourceSubtitles({ kind: 'embed', provider: 'youtube', videoId: 'x' })).toEqual([]);
  });

  it('passes the declared sidecars through', () => {
    const subtitles = [{ url: 'https://e/en.vtt', label: 'English', lang: 'en' }];
    expect(sourceSubtitles({ kind: 'hls', url: 'https://e/x.m3u8', subtitles })).toEqual(subtitles);
    expect(sourceSubtitles({ kind: 'file', url: 'https://e/x.mp4' })).toEqual([]);
  });
});

describe('sourceTitle', () => {
  it('trims, and is empty when there is none', () => {
    expect(sourceTitle({ kind: 'file', url: 'u', title: '  Arrival  ' })).toBe('Arrival');
    expect(sourceTitle({ kind: 'file', url: 'u' })).toBe('');
  });
});

describe('sameSource', () => {
  /**
   * The whole point: a parent that recomputes a label must not restart the
   * video. Only the media identity counts.
   */
  it('ignores the title and the poster', () => {
    const a: MiniTvSource = { kind: 'file', url: 'https://e/x.mp4', title: 'A' };
    const b: MiniTvSource = { kind: 'file', url: 'https://e/x.mp4', title: 'B', poster: 'p.jpg' };
    expect(sameSource(a, b)).toBe(true);
  });

  it('distinguishes a different url, a different kind and a different embed', () => {
    expect(sameSource({ kind: 'file', url: 'a' }, { kind: 'file', url: 'b' })).toBe(false);
    expect(sameSource({ kind: 'file', url: 'a' }, { kind: 'hls', url: 'a' })).toBe(false);
    expect(
      sameSource(
        { kind: 'embed', provider: 'youtube', videoId: 'a' },
        { kind: 'embed', provider: 'youtube', videoId: 'b' },
      ),
    ).toBe(false);
    expect(
      sameSource(
        { kind: 'embed', provider: 'youtube', videoId: 'a' },
        { kind: 'embed', provider: 'vimeo', videoId: 'a' },
      ),
    ).toBe(false);
  });

  it('handles nulls', () => {
    expect(sameSource(null, null)).toBe(true);
    expect(sameSource(null, { kind: 'file', url: 'a' })).toBe(false);
  });
});
