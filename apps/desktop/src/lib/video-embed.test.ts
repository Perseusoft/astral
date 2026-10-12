import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { resetVideoEmbedBase, videoEmbedBase, youtubeEmbedUrl } = await import('./video-embed');

/**
 * The player URL is the whole fix, so these are the two properties it has to
 * keep:
 *
 *  - it never points at `youtube-nocookie.com` from the app's own document.
 *    That document is `tauri://localhost`, WebKit sends no `Referer` from a
 *    non-http(s) document, and YouTube answers a referer-less embed with error
 *    153. The iframe must point at the local embed origin instead.
 *  - the id is path-safe before it is interpolated, because on the Rust side
 *    validation is the only thing standing between the id and the HTML it is
 *    written into. The *per-provider* grammar is no longer checked here: the
 *    registry publishes `id_patterns` and a Rust test proves no pattern refuses
 *    an id the route would serve, so a second copy in TypeScript could only
 *    drift — and its drift was invisible, rendering as "this video cannot be
 *    played".
 */

beforeEach(() => {
  invoke.mockReset();
  resetVideoEmbedBase();
});

describe('youtubeEmbedUrl', () => {
  /**
   * The shape `video_embed_base` actually returns.
   *
   * A *template*, not a prefix: the single-use token sits between the provider
   * slug and the id, so there is no string you can append an id to and get the
   * route. This is the regression that matters most in this file — the previous
   * implementation did `` `${base}/${videoId}` ``, which against this value
   * produces `…/embed/{provider}/<token>/<id>` with a literal `{provider}` in
   * it, 404s on an origin nobody is watching, and shows the user a blank frame.
   */
  const template = 'http://127.0.0.1:51234/embed/{provider}/0123456789abcdef0123456789abcdef';

  it('substitutes the provider slug rather than appending to it', () => {
    expect(youtubeEmbedUrl(template, 'aqz-KE-bpKQ')).toBe(
      'http://127.0.0.1:51234/embed/youtube/0123456789abcdef0123456789abcdef/aqz-KE-bpKQ',
    );
  });

  it('leaves no placeholder behind', () => {
    const url = youtubeEmbedUrl(template, 'aqz-KE-bpKQ');
    expect(url).not.toContain('{provider}');
    expect(url).not.toContain('{');
  });

  it('never produces a URL on a youtube host', () => {
    const url = youtubeEmbedUrl(template, 'aqz-KE-bpKQ');
    expect(url).not.toContain('youtube.com');
    expect(url).not.toContain('youtube-nocookie.com');
    expect(url?.startsWith('http://127.0.0.1:')).toBe(true);
  });

  /**
   * Path safety only. An eleven-character check would be a second copy of the
   * registry's grammar; these are the inputs that would escape the path
   * segment, which is what this side is still responsible for.
   */
  it('returns null for an id that would not survive a path segment', () => {
    expect(youtubeEmbedUrl(template, 'not an id')).toBeNull();
    expect(youtubeEmbedUrl(template, '')).toBeNull();
    expect(youtubeEmbedUrl(template, 'aqz-KE-bpKQ/../../secret')).toBeNull();
  });

  /**
   * An id the old hardcoded regex refused and the registry serves.
   *
   * Not every provider's ids are eleven characters — this is the drift the
   * deleted regex would have caused the moment `youtubeEmbedUrl` was pointed at
   * anything but YouTube, and it is why the grammar lives in one place now.
   */
  it('no longer refuses an id on length alone', () => {
    expect(youtubeEmbedUrl(template, '2898057450')).toContain('/2898057450');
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
