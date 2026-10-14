/**
 * The seed table, asserted as a table.
 *
 * This list exists to be added to — the user picked eight and will want more —
 * so the interesting failures are all editing failures: a row whose `how` says
 * Mini TV with nothing to look up, two rows keyed to the same domain so one
 * silently reports the other's session, a `url` that is not the `domain` the
 * session is read from, a slug claimed for a brand that is also left in "more
 * sources". Every one of those ships green without this file.
 */

import { describe, expect, it } from 'vitest';
import type { EmbedProvider } from '../components/video/embed-providers';
import {
  STREAMING_SERVICES,
  claimedProviderSlugs,
  resolvePlayback,
  unclaimedProviders,
  type StreamingService,
} from './streaming-services';

function provider(slug: string): EmbedProvider {
  return {
    slug,
    displayName: slug,
    aspectRatio: 16 / 9,
    liveCapable: false,
    audioOnly: false,
    borrowedPlayerId: false,
    idParts: ['video_id'],
    idPatterns: [],
  };
}

/** The eight slugs `crates/prism/src/video.rs` ships, in its order. */
const REGISTRY = [
  'youtube',
  'vimeo',
  'dailymotion',
  'twitch',
  'twitch_vod',
  'soundcloud',
  'odysee',
  'peertube',
].map(provider);

describe('the seeded table is the eight the user asked for', () => {
  it('holds exactly those brands, in the order they were named', () => {
    expect(STREAMING_SERVICES.map((s) => s.name)).toEqual([
      'Netflix',
      'Prime Video',
      'Disney+',
      'HBO Max',
      'Apple TV+',
      'Crunchyroll',
      'YouTube',
      'Twitch',
    ]);
  });

  it('gives every row a unique id and a unique domain', () => {
    const ids = STREAMING_SERVICES.map((s) => s.id);
    const domains = STREAMING_SERVICES.map((s) => s.domain);
    expect(new Set(ids).size, 'two rows share an id').toBe(ids.length);
    // Two rows on one domain would make them share a session verdict, so one
    // brand would report the other's sign-in state.
    expect(new Set(domains).size, 'two rows share a domain').toBe(domains.length);
  });

  it('opens an https URL whose host matches the domain the session is read from', () => {
    for (const service of STREAMING_SERVICES) {
      const url = new URL(service.url);
      expect(url.protocol, `${service.id} is not https`).toBe('https:');
      // Not cosmetic: the session verdict is keyed by `domain` while the button
      // opens `url`, so a row whose two halves disagree reports one site's
      // session beside another site's button.
      const host = url.hostname.replace(/^www\./, '');
      expect(host, `${service.id} opens ${host} but reads sessions for ${service.domain}`).toBe(
        service.domain,
      );
      expect(service.domain).toBe(service.domain.toLowerCase());
      expect(service.domain.startsWith('www.')).toBe(false);
    }
  });

  /**
   * A `minitv` row with no slug cannot be checked against the registry, and a
   * `browser` row with one is claiming a frame it never asks for. Both are one
   * careless line, and both are invisible at runtime until someone presses the
   * row.
   */
  it('declares provider slugs on exactly the Mini TV rows', () => {
    for (const service of STREAMING_SERVICES) {
      if (service.how === 'minitv') {
        expect(service.providerSlugs?.length, `${service.id} claims Mini TV with no slug`).toBeGreaterThan(0);
      } else {
        expect(service.providerSlugs, `${service.id} is a browser row with slugs`).toBeUndefined();
      }
    }
  });

  it('claims only slugs the Rust registry actually ships', () => {
    const shipped = new Set(REGISTRY.map((p) => p.slug));
    for (const slug of claimedProviderSlugs()) {
      expect(shipped.has(slug), `the table claims \`${slug}\`, which video.rs does not ship`).toBe(
        true,
      );
    }
  });

  it('is two framed and six opened', () => {
    const framed = STREAMING_SERVICES.filter((s) => s.how === 'minitv');
    const opened = STREAMING_SERVICES.filter((s) => s.how === 'browser');
    expect(framed.map((s) => s.id)).toEqual(['youtube', 'twitch']);
    expect(opened).toHaveLength(6);
  });
});

describe('"more sources" is the registry minus what streaming claimed', () => {
  /**
   * The five the user named for that section, and they come out by subtraction
   * rather than from a second hand-written list — so a provider Rust adds
   * tomorrow lands here on its own instead of belonging to neither section.
   */
  it('leaves exactly Vimeo, Dailymotion, SoundCloud, Odysee and PeerTube', () => {
    expect(unclaimedProviders(REGISTRY).map((p) => p.slug)).toEqual([
      'vimeo',
      'dailymotion',
      'soundcloud',
      'odysee',
      'peertube',
    ]);
  });

  /**
   * `twitch_vod` is the reason `providerSlugs` is a list. It is a second row in
   * `video.rs` for the same brand — a past broadcast is a different query
   * parameter on the same player — and claiming only `twitch` would file half
   * of Twitch under a heading meaning "not a streaming service".
   */
  it('keeps both halves of Twitch out of it', () => {
    const slugs = unclaimedProviders(REGISTRY).map((p) => p.slug);
    expect(slugs).not.toContain('twitch');
    expect(slugs).not.toContain('twitch_vod');
  });

  it('shows a provider Rust adds that nobody has claimed', () => {
    const slugs = unclaimedProviders([...REGISTRY, provider('nebula')]).map((p) => p.slug);
    expect(slugs).toContain('nebula');
  });
});

describe('a Mini TV claim is checked, never assumed', () => {
  const youtube = STREAMING_SERVICES.find((s) => s.id === 'youtube')!;
  const netflix = STREAMING_SERVICES.find((s) => s.id === 'netflix')!;

  it('resolves to the registry record, so badges come from Rust', () => {
    const result = resolvePlayback(youtube, REGISTRY);
    expect(result.kind).toBe('minitv');
    expect(result.kind === 'minitv' && result.provider.slug).toBe('youtube');
  });

  it('takes the first slug it finds, so a brand with two rows still resolves', () => {
    const twitch = STREAMING_SERVICES.find((s) => s.id === 'twitch')!;
    const vodOnly = REGISTRY.filter((p) => p.slug !== 'twitch');
    const result = resolvePlayback(twitch, vodOnly);
    expect(result.kind === 'minitv' && result.provider.slug).toBe('twitch_vod');
  });

  /**
   * `null` is "has not answered" and `[]` is "answered with nothing". They are
   * opposite facts and must not merge — the same discipline `reached` carries
   * in `connector-catalog.ts`, for the same reason.
   */
  it('separates an unread registry from an empty one', () => {
    expect(resolvePlayback(youtube, null).kind).toBe('registry-unread');
    expect(resolvePlayback(youtube, []).kind).toBe('registry-missing');
  });

  it('names every slug it looked for when it finds none', () => {
    const result = resolvePlayback(youtube, [provider('vimeo')]);
    expect(result.kind === 'registry-missing' && result.slug).toBe('youtube');
  });

  it('never consults the registry for a browser row', () => {
    expect(resolvePlayback(netflix, null).kind).toBe('browser');
    expect(resolvePlayback(netflix, []).kind).toBe('browser');
    expect(resolvePlayback(netflix, REGISTRY).kind).toBe('browser');
  });

  /** A table typo, reported as the mismatch it is rather than as a registry fault. */
  it('reports a Mini TV row with no slugs as a mismatch naming the row', () => {
    const broken: StreamingService = {
      id: 'broken',
      name: 'Broken',
      domain: 'broken.test',
      url: 'https://broken.test',
      how: 'minitv',
    };
    const result = resolvePlayback(broken, REGISTRY);
    expect(result.kind).toBe('registry-missing');
    expect(result.kind === 'registry-missing' && result.slug).toContain('broken');
  });
});
