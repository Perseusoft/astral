import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { isYouTubeId, resetVideoEmbedBase, videoEmbedBase, youtubeEmbedUrl } = await import(
  './video-embed'
);

/**
 * The player URL is the whole fix, so these are the two properties it has to
 * keep:
 *
 *  - it never points at `youtube-nocookie.com` from the app's own document.
 *    That document is `tauri://localhost`, WebKit sends no `Referer` from a
 *    non-http(s) document, and YouTube answers a referer-less embed with error
 *    153. The iframe must point at the local embed origin instead.
 *  - the eleven-character id is validated before it is interpolated, because on
 *    the Rust side that validation is the only thing standing between the id and
 *    the HTML it is written into.
 */

beforeEach(() => {
  invoke.mockReset();
  resetVideoEmbedBase();
});

describe('isYouTubeId', () => {
  it('accepts exactly eleven characters of the URL-safe alphabet', () => {
    expect(isYouTubeId('aqz-KE-bpKQ')).toBe(true);
    expect(isYouTubeId('jNQXAC9IVRw')).toBe(true);
    expect(isYouTubeId('___________')).toBe(true);
  });

  it('rejects everything else', () => {
    for (const bad of [
      '',
      'aqz-KE-bpK', // ten
      'aqz-KE-bpKQ1', // twelve
      'aqz KE-bpKQ',
      'aqz.KE-bpKQ',
      '../../../etc',
      'aqz-KE-bpKQ?autoplay=0',
      'aqz-KE-bpKQ/..',
      'aqz-KE-bpKQ\n',
    ]) {
      expect(isYouTubeId(bad), `${JSON.stringify(bad)} should be rejected`).toBe(false);
    }
  });
});

describe('youtubeEmbedUrl', () => {
  const base = 'http://127.0.0.1:51234/embed/youtube/0123456789abcdef0123456789abcdef';

  it('hangs the id off the local embed origin', () => {
    expect(youtubeEmbedUrl(base, 'aqz-KE-bpKQ')).toBe(`${base}/aqz-KE-bpKQ`);
  });

  it('never produces a URL on a youtube host', () => {
    const url = youtubeEmbedUrl(base, 'aqz-KE-bpKQ');
    expect(url).not.toContain('youtube.com');
    expect(url).not.toContain('youtube-nocookie.com');
    expect(url?.startsWith('http://127.0.0.1:')).toBe(true);
  });

  it('returns null rather than a URL the embed origin would 404', () => {
    expect(youtubeEmbedUrl(base, 'not an id')).toBeNull();
    expect(youtubeEmbedUrl(base, '')).toBeNull();
    expect(youtubeEmbedUrl(base, 'aqz-KE-bpKQ/../../secret')).toBeNull();
  });
});

describe('videoEmbedBase', () => {
  it('asks Rust once and reuses the answer', async () => {
    invoke.mockResolvedValue('http://127.0.0.1:51234/embed/youtube/abc');
    const first = await videoEmbedBase();
    const second = await videoEmbedBase();
    expect(first).toBe('http://127.0.0.1:51234/embed/youtube/abc');
    expect(second).toBe(first);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('video_embed_base');
  });

  /**
   * A failure must not be cached: binding a loopback port can fail for reasons
   * that pass, and a cached rejection would mean the player stays broken for the
   * rest of the session even though pressing play again would have worked.
   */
  it('retries after a failure instead of caching it', async () => {
    invoke.mockRejectedValueOnce(new Error('could not bind a loopback port'));
    await expect(videoEmbedBase()).rejects.toThrow('could not bind a loopback port');

    invoke.mockResolvedValueOnce('http://127.0.0.1:51235/embed/youtube/def');
    await expect(videoEmbedBase()).resolves.toBe('http://127.0.0.1:51235/embed/youtube/def');
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
