import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmbedProvider } from './embed-providers';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const {
  DEFAULT_ASPECT_RATIO,
  embedProviders,
  embedUrl,
  FALLBACK_IFRAME_ALLOW,
  findProvider,
  iframeAllow,
  isSafeVideoId,
  parseAspectRatio,
  parseProvider,
  parseProviderTable,
  PROVIDER_TABLE_COMMAND,
  ProviderTableError,
  resetEmbedProviders,
} = await import('./embed-providers');

/**
 * The provider table is read from Rust and never written down in TypeScript.
 *
 * `embed.rs` is the thing that validates a video id per provider, writes the
 * wrapper HTML and sets the frame's CSP. A TypeScript copy of its registry
 * would be a second source of truth for a security boundary, and the failure
 * is quiet: the frontend offers a provider the backend 404s.
 *
 * The command name and the payload shape are *expected* rather than observed —
 * the Rust generalisation is being written in parallel — so most of this file
 * is about failing with a sentence that names the mismatch instead of
 * `undefined is not an object`.
 */

beforeEach(() => {
  invoke.mockReset();
  resetEmbedProviders();
});

describe('parseProvider', () => {
  it('reads the snake_case shape this repo uses elsewhere', () => {
    expect(
      parseProvider(
        {
          slug: 'youtube',
          display_name: 'YouTube',
          aspect_ratio: 1.7777777,
          live_capable: true,
          allow: 'autoplay; fullscreen',
        },
        0,
      ),
    ).toEqual({
      slug: 'youtube',
      displayName: 'YouTube',
      aspectRatio: 1.7777777,
      liveCapable: true,
      audioOnly: false,
      borrowedPlayerId: false,
      allow: 'autoplay; fullscreen',
      idParts: ['video_id'],
      idPatterns: [],
    });
  });

  /**
   * The row the registry actually ships, copied from `video_embed_providers`.
   *
   * Asserted in full because every field in it is one the player or the window
   * reads, and three of them (`name`, `time_api`, `id_patterns`) did not exist
   * when this parser was written — the parser was tolerant enough to survive
   * them, which meant it silently ignored them instead.
   */
  it('reads the real YouTube row, including the fields added since', () => {
    expect(
      parseProvider(
        {
          slug: 'youtube',
          name: 'YouTube',
          aspect_ratio: 1.7777777777777777,
          live_capable: true,
          audio_only: false,
          allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
          time_api: 'youtube-iframe-api',
          frame_origin: 'https://www.youtube-nocookie.com',
          id_parts: ['video_id'],
          id_patterns: ['^[A-Za-z0-9_-]{11}$'],
        },
        0,
      ),
    ).toEqual({
      slug: 'youtube',
      // `name`, not the slug. Without reading it the UI said "youtube".
      displayName: 'YouTube',
      aspectRatio: 1.7777777777777777,
      liveCapable: true,
      audioOnly: false,
      borrowedPlayerId: false,
      allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
      timeApi: 'youtube-iframe-api',
      idParts: ['video_id'],
      idPatterns: ['^[A-Za-z0-9_-]{11}$'],
    });
  });

  /**
   * SoundCloud has no aspect ratio at all — it is 400px tall at any width.
   *
   * Exactly one of `aspect_ratio` and `fixed_height_px` is present per row, so
   * `aspectRatio` keeps its 16:9 default for a consumer that needs *a* number
   * to lay out with, and `fixedHeightPx` is the signal that the number is a
   * container rather than a promise about the content.
   */
  it('reads a fixed-height, audio-only row', () => {
    const row = parseProvider(
      { slug: 'soundcloud', name: 'SoundCloud', fixed_height_px: 400, audio_only: true },
      0,
    );
    expect(row.fixedHeightPx).toBe(400);
    expect(row.audioOnly).toBe(true);
    expect(row.aspectRatio).toBe(DEFAULT_ASPECT_RATIO);
  });

  /**
   * `borrowed_player_id` was serialised by Rust and dropped here.
   *
   * The registry's own words for it: "this provider may stop working without
   * notice, and the UI should be able to say so". Unparsed, the UI could not —
   * the Conectores menu is the first screen that wanted to, and it shows the
   * row a "may break" badge. Read in both spellings, like every other field.
   */
  it('reads whether the provider is framed through a borrowed player id', () => {
    expect(parseProvider({ slug: 'a', borrowed_player_id: true }, 0).borrowedPlayerId).toBe(true);
    expect(parseProvider({ slug: 'b', borrowedPlayerId: true }, 0).borrowedPlayerId).toBe(true);
    // Absent means no, which is the common case and the safe claim: a row is
    // only warned about when the registry says to warn about it.
    expect(parseProvider({ slug: 'c' }, 0).borrowedPlayerId).toBe(false);
  });

  /** Multi-segment ids: Odysee is a name plus a claim id. */
  it('keeps every id part in order', () => {
    const row = parseProvider(
      { slug: 'odysee', name: 'Odysee', id_parts: ['name', 'claim_id'], id_patterns: ['^@?.+$', '^[0-9a-f]+$'] },
      0,
    );
    expect(row.idParts).toEqual(['name', 'claim_id']);
    expect(row.idPatterns).toHaveLength(2);
  });

  /** `serde(rename_all = "camelCase")` is one attribute away. */
  it('reads the camelCase shape too', () => {
    expect(
      parseProvider({ slug: 'vimeo', displayName: 'Vimeo', aspectRatio: '16:9', liveCapable: false }, 0),
    ).toMatchObject({ slug: 'vimeo', displayName: 'Vimeo' });
  });

  it('falls back to the slug for a missing display name', () => {
    expect(parseProvider({ slug: 'twitch' }, 0)).toEqual({
      slug: 'twitch',
      displayName: 'twitch',
      aspectRatio: DEFAULT_ASPECT_RATIO,
      liveCapable: false,
      audioOnly: false,
      borrowedPlayerId: false,
      allow: undefined,
      idParts: ['video_id'],
      idPatterns: [],
    });
  });

  it('names the missing field rather than throwing a TypeError', () => {
    expect(() => parseProvider({ display_name: 'YouTube' }, 2)).toThrow(ProviderTableError);
    expect(() => parseProvider({ display_name: 'YouTube' }, 2)).toThrow(/entry 2 has no `slug`/);
    // …and lists what it did find, which is the one fact needed to fix it.
    expect(() => parseProvider({ display_name: 'YouTube' }, 2)).toThrow(/display_name/);
  });

  it('names the type when the entry is not an object at all', () => {
    expect(() => parseProvider('youtube', 0)).toThrow(/entry 0 is string, not an object/);
    expect(() => parseProvider(null, 1)).toThrow(/entry 1 is null/);
  });

  /** The slug becomes a URL path segment. Anything outside the alphabet is an
      escaping bug or an attempt at one. */
  it('refuses a slug that is not a path-safe identifier', () => {
    for (const slug of ['You Tube', '../etc', 'YouTube', 'you/tube', '-lead', '', 'a b']) {
      expect(() => parseProvider({ slug }, 0), slug).toThrow(ProviderTableError);
    }
  });
});

describe('parseAspectRatio', () => {
  it('accepts a number, a colon ratio and a slash ratio', () => {
    expect(parseAspectRatio(1.7777)).toBeCloseTo(1.7777);
    expect(parseAspectRatio('16:9')).toBeCloseTo(16 / 9);
    expect(parseAspectRatio('16/9')).toBeCloseTo(16 / 9);
    expect(parseAspectRatio('9:16')).toBeCloseTo(9 / 16);
    expect(parseAspectRatio('1.85:1')).toBeCloseTo(1.85);
    expect(parseAspectRatio('1.7777')).toBeCloseTo(1.7777);
  });

  it('defaults rather than throwing, because a letterbox beats a missing provider', () => {
    for (const bad of [undefined, null, 0, -1, 'wide', '16:0', '0:9', {}, Number.NaN]) {
      expect(parseAspectRatio(bad), JSON.stringify(bad)).toBe(DEFAULT_ASPECT_RATIO);
    }
  });

  /** A ratio outside the range is a unit mix-up, and honouring it would
      collapse the player to a line. */
  it('clamps an absurd ratio', () => {
    expect(parseAspectRatio(100)).toBe(4);
    expect(parseAspectRatio(0.001)).toBe(0.25);
  });
});

describe('parseProviderTable', () => {
  it('reads a bare array', () => {
    expect(parseProviderTable([{ slug: 'youtube' }, { slug: 'vimeo' }])).toHaveLength(2);
  });

  /** A Rust command that grows a wrapper struct is a likely, benign evolution. */
  it('reads a `{ providers: [...] }` wrapper too', () => {
    expect(parseProviderTable({ providers: [{ slug: 'youtube' }] })).toHaveLength(1);
  });

  it('accepts an empty table, which is a state the UI can say', () => {
    expect(parseProviderTable([])).toEqual([]);
  });

  it('names the shape it got for anything else', () => {
    expect(() => parseProviderTable(null)).toThrow(/returned null, expected an array/);
    expect(() => parseProviderTable('youtube')).toThrow(/returned a string/);
    expect(() => parseProviderTable({ youtube: {} })).toThrow(/returned a object/);
    expect(() => parseProviderTable(null)).toThrow(new RegExp(PROVIDER_TABLE_COMMAND));
  });

  it('refuses a duplicate slug, because the slug is the routing key', () => {
    expect(() => parseProviderTable([{ slug: 'youtube' }, { slug: 'youtube' }])).toThrow(
      /lists `youtube` twice/,
    );
  });
});

describe('embedProviders', () => {
  it('asks Rust once and reuses the answer', async () => {
    invoke.mockResolvedValue([{ slug: 'youtube', display_name: 'YouTube' }]);
    const first = await embedProviders();
    const second = await embedProviders();
    expect(second).toBe(first);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith(PROVIDER_TABLE_COMMAND);
  });

  /**
   * A missing command arrives from Tauri as a plain string. Wrapping it names
   * the command, which is the only fact needed to reconcile the two sides.
   */
  it('names the command when it does not exist', async () => {
    invoke.mockRejectedValueOnce('Command video_embed_providers not found');
    await expect(embedProviders()).rejects.toThrow(ProviderTableError);
    invoke.mockRejectedValueOnce('Command video_embed_providers not found');
    await expect(embedProviders()).rejects.toThrow(
      new RegExp(`could not read the video provider table from \`${PROVIDER_TABLE_COMMAND}\``),
    );
  });

  /** Not cached: the command can be missing only because Rust has not merged yet. */
  it('retries after a failure instead of caching it', async () => {
    invoke.mockRejectedValueOnce('not found');
    await expect(embedProviders()).rejects.toThrow();
    invoke.mockResolvedValueOnce([{ slug: 'youtube' }]);
    await expect(embedProviders()).resolves.toHaveLength(1);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('passes a shape error through unwrapped, so the message stays specific', async () => {
    invoke.mockResolvedValueOnce([{ display_name: 'YouTube' }]);
    await expect(embedProviders()).rejects.toThrow(/has no `slug`/);
  });
});

describe('isSafeVideoId', () => {
  it('accepts the ids providers actually use', () => {
    expect(isSafeVideoId('aqz-KE-bpKQ')).toBe(true); // YouTube
    expect(isSafeVideoId('148751763')).toBe(true); // Vimeo
    expect(isSafeVideoId('some_channel.name')).toBe(true);
  });

  /**
   * Not the real validation — Rust's per-provider check is, and it is the one
   * that matters because Rust interpolates the id into HTML. This only has to
   * guarantee no malformed id ever leaves TypeScript as a URL path.
   */
  it('refuses anything that would change the URL path', () => {
    for (const bad of [
      '',
      '../../secret',
      'a/b',
      'a b',
      'a?autoplay=0',
      'a#t=1',
      'a..b',
      '..',
      '-leading',
      'a'.repeat(200),
      'a\nb',
      'a%2fb',
    ]) {
      expect(isSafeVideoId(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('embedUrl', () => {
  const token = '0123456789abcdef0123456789abcdef';
  const generalised = `http://127.0.0.1:51234/embed/${token}`;
  const legacy = `http://127.0.0.1:51234/embed/youtube/${token}`;
  const id = 'aqz-KE-bpKQ';

  /** The documented generalised shape: the provider is ours to append. */
  it('appends provider and id to the generalised base', () => {
    expect(embedUrl(generalised, 'youtube', id)).toBe(`${generalised}/youtube/${id}`);
    expect(embedUrl(generalised, 'vimeo', '148751763')).toBe(`${generalised}/vimeo/148751763`);
  });

  /** Today's shape, so this compiles and runs against either side of the merge. */
  it('appends only the id to the legacy per-provider base', () => {
    expect(embedUrl(legacy, 'youtube', id)).toBe(`${legacy}/${id}`);
  });

  /**
   * A base minted for `youtube` cannot play a `vimeo` id, and appending one
   * anyway would 404 with no explanation.
   */
  it('refuses a legacy base asked for the wrong provider', () => {
    expect(() => embedUrl(legacy, 'vimeo', '148751763')).toThrow(
      /bound to provider `youtube` but `vimeo` was asked for/,
    );
  });

  it('never produces a URL on a provider host', () => {
    const url = embedUrl(generalised, 'youtube', id)!;
    expect(url).not.toContain('youtube.com');
    expect(url).not.toContain('youtube-nocookie.com');
    expect(url.startsWith('http://127.0.0.1:')).toBe(true);
  });

  it('returns null for an id it will not put in a path', () => {
    expect(embedUrl(generalised, 'youtube', '../../secret')).toBeNull();
    expect(embedUrl(generalised, 'youtube', '')).toBeNull();
  });

  /**
   * Loud, not null: a base of an unrecognised shape is a Rust/TS contract
   * break, and returning null would render it as "this video cannot be
   * played", sending whoever debugs it to look at the video.
   */
  it('throws with a sentence for a base shape it does not recognise', () => {
    expect(() => embedUrl('http://127.0.0.1:51234/', 'youtube', id)).toThrow(
      /has no `\/embed\/` segment/,
    );
    expect(() => embedUrl(`http://127.0.0.1:51234/embed/a/b/c`, 'youtube', id)).toThrow(
      /has 3 segments after `\/embed\/`/,
    );
  });

  it('tolerates a trailing slash on the base', () => {
    expect(embedUrl(`${generalised}/`, 'youtube', id)).toBe(`${generalised}/youtube/${id}`);
  });
});

/**
 * A provider row with the boring fields filled in.
 *
 * The registry's rows grew `audio_only`, `id_parts` and `id_patterns`, all of
 * which the parser always produces and none of which these tests are about.
 * A helper keeps the interesting field on each line visible instead of buried
 * in six defaults.
 */
function row(fields: Partial<EmbedProvider> & { slug: string }): EmbedProvider {
  return {
    displayName: fields.slug,
    aspectRatio: 16 / 9,
    liveCapable: false,
    audioOnly: false,
    borrowedPlayerId: false,
    idParts: ['video_id'],
    idPatterns: [],
    ...fields,
  };
}

describe('findProvider', () => {
  const providers = [
    row({ slug: 'youtube', displayName: 'YouTube', liveCapable: true }),
    row({ slug: 'vimeo', displayName: 'Vimeo' }),
  ];

  it('finds one, or says nothing', () => {
    expect(findProvider(providers, 'vimeo')?.displayName).toBe('Vimeo');
    expect(findProvider(providers, 'netflix')).toBeNull();
    expect(findProvider([], 'youtube')).toBeNull();
  });
});

describe('iframeAllow', () => {
  /**
   * Read from the table rather than hardcoded because it is a permission
   * grant: `encrypted-media` to a provider that does not need it is a
   * capability handed out for nothing.
   */
  it('prefers what Rust said', () => {
    expect(
      iframeAllow(row({ slug: 'x', displayName: 'X', aspectRatio: 1, allow: 'autoplay' })),
    ).toBe('autoplay');
  });

  /**
   * An empty `allow` is not the safe default it looks like: it disables the
   * provider's own fullscreen and PiP buttons, which reads as a broken player.
   */
  it('falls back to the set the YouTube wrapper already ships with', () => {
    expect(iframeAllow(null)).toBe(FALLBACK_IFRAME_ALLOW);
    expect(
      iframeAllow(row({ slug: 'x', displayName: 'X', aspectRatio: 1, allow: '  ' })),
    ).toBe(FALLBACK_IFRAME_ALLOW);
    expect(FALLBACK_IFRAME_ALLOW).toContain('picture-in-picture');
  });
});
