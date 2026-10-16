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
import { hasBrandColor } from './provider-icon';
import { WITHOUT_ARTWORK } from './provider-logos';
import { providerMark } from './provider-mark';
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

/* ────────────────────────────────────────────────────────────────────
 * The mark
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The brand's own colour behind the brand's own initial.
 *
 * The menu rendered Netflix as a **purple N**, Prime Video a **green P** and
 * Disney+ a **magenta D**, because a slug with no entry in `provider-icon.ts`'s
 * `KNOWN` table falls to `hashColor` — a hue off a string hash. Deterministic,
 * stable, and wrong: in a menu whose entire job is letting someone find a brand
 * at a glance, a wrong-coloured initial is worse than useless, because people
 * scan for Netflix red and a purple square costs them the scan.
 *
 * The fix is data, not a mechanism: an entry per brand in the one coloured-mark
 * table this app has, reached through the one resolver (`providerMark`). No
 * artwork is fetched from any brand's own server — see that table's header for
 * why the gateway's `/v1/mark/resolve` does not fit either. The colour is the
 * tile under the artwork too, for the six services that have some (below).
 *
 * These assertions are what makes adding a ninth service fail the suite rather
 * than ship a hash-coloured letter.
 */
describe('every service has its own brand colour, not a hashed one', () => {
  it('resolves a hand-picked colour for all eight', () => {
    for (const service of STREAMING_SERVICES) {
      expect(
        hasBrandColor(service.id),
        `${service.name} (${service.id}) has no brand colour, so it will render a ` +
          `hash-coloured letter — add it to KNOWN in lib/provider-icon.ts`,
      ).toBe(true);
    }
  });

  /**
   * `hsl(...)` is `hashColor`'s signature and nothing else in that table
   * produces one, so this catches a brand that lost its entry even if
   * `hasBrandColor` is ever loosened.
   */
  it('never paints a brand with a hash colour', () => {
    for (const service of STREAMING_SERVICES) {
      const mark = providerMark(service.id);
      expect(mark.color, `${service.name} is hash-coloured`).not.toMatch(/^hsl\(/);
      expect(mark.color, `${service.name} has no colour`).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  /** The four colours a user would notice immediately if they were wrong. */
  it('uses the colours the brands are actually known by', () => {
    const colorOf = (id: string): string => providerMark(id).color.toUpperCase();
    expect(colorOf('netflix'), 'Netflix is red').toBe('#E50914');
    expect(colorOf('youtube'), 'YouTube is red').toBe('#FF0000');
    expect(colorOf('twitch'), 'Twitch is purple').toBe('#9146FF');
    expect(colorOf('crunchyroll'), 'Crunchyroll is orange').toBe('#F47521');
  });

  /** The initial has to be the brand's own, not the slug's first character. */
  it('draws the brand initial, which is not always the slug initial', () => {
    for (const service of STREAMING_SERVICES) {
      const letter = providerMark(service.id).badge.letter;
      expect(letter, `${service.name} has no letter`).toHaveLength(1);
      expect(letter, `${service.name} renders "${letter}", which is not its initial`).toBe(
        service.name.charAt(0).toUpperCase(),
      );
    }
  });

  /**
   * The letter has to be readable on the brand's colour, in both themes.
   *
   * Hardcoding white was the first attempt and it failed on two of the eight:
   * Prime Video's `#00A8E1` is 2.73:1 against white and Crunchyroll's `#F47521`
   * is 2.83:1 — their real brand colours, and far too light for white text. The
   * answer is not to darken somebody's brand, it is to flip the ink, which is
   * what `providerMark.ink` does: those two score 7.69:1 and 7.41:1 in
   * near-black.
   *
   * The mark is independent of the theme — the brand colour is the background,
   * not the surface — so one check covers light and dark. What the theme *can*
   * take away is the square's edge, which is what the `box-shadow` ring in
   * `ConnectorsMenu`'s `Mark` is for.
   */
  it('keeps every letter readable on its brand colour', () => {
    const channel = (c: number): number =>
      c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
    };

    for (const service of STREAMING_SERVICES) {
      const mark = providerMark(service.id);
      const [lo, hi] = [luminance(mark.color), luminance(mark.ink)].sort((a, b) => a - b);
      const contrast = (hi! + 0.05) / (lo! + 0.05);
      // 3:1 — WCAG AA for large and bold text, which is what a 700-weight glyph
      // in a 22px chip is. The tightest of the eight is YouTube at 3.998:1,
      // which is white on red and staying that way.
      expect(
        contrast,
        `${mark.badge.letter} in ${mark.ink} on ${service.name}'s ${mark.color} is only ` +
          `${contrast.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  /**
   * The ink flips for exactly the two colours white fails on, and for no
   * others.
   *
   * YouTube is the one that pins the rule. Its red measures 4.00:1 under white
   * and 5.25:1 under near-black, so a "pick the higher contrast" rule would
   * draw a black Y on YouTube red — which nobody has ever seen, because every
   * YouTube mark in the world is a white glyph on red. White is the default and
   * the flip is an exception, not an optimisation.
   */
  it('flips the ink for the two brand colours that are too light for white', () => {
    expect(providerMark('prime-video').ink, 'Prime Video is 2.73:1 under white').toBe('#101014');
    expect(providerMark('crunchyroll').ink, 'Crunchyroll is 2.83:1 under white').toBe('#101014');
    for (const id of ['netflix', 'disney-plus', 'hbo-max', 'apple-tv-plus', 'youtube', 'twitch']) {
      expect(providerMark(id).ink, `${id} should keep a white glyph`).toBe('#FFFFFF');
    }
  });
});

/**
 * Every service draws a mark: its real artwork, or its letter on purpose.
 *
 * The failure this guards is the silent one. A logo entry whose path is empty,
 * or a service that falls out of both the artwork table and the "deliberately
 * none" table, renders as an empty coloured square — which looks like a
 * loading state, not a bug, and nobody notices it in review.
 *
 * What this cannot prove: that a path is the right company's mark, that it is
 * centred, or that it is legible at 13px. Those are on-screen facts and jsdom
 * has no screen.
 */
describe('every service draws its brand mark', () => {
  /** Six have Simple Icons artwork. Pinned so a lost or added entry is a decision. */
  const WITH_ARTWORK = ['netflix', 'hbo-max', 'apple-tv-plus', 'crunchyroll', 'youtube', 'twitch'];

  it('resolves every one of the eight to artwork or to its letter, never to nothing', () => {
    for (const service of STREAMING_SERVICES) {
      const mark = providerMark(service.id);
      const declaredNone = Object.prototype.hasOwnProperty.call(WITHOUT_ARTWORK, service.id);
      if (mark.logo) {
        expect(
          mark.logo.path.trim(),
          `${service.name} (${service.id}) resolves to a logo with an empty path, so its ` +
            `tile renders as an empty square`,
        ).toMatch(/^[Mm][\d.\s-]/);
        expect(
          declaredNone,
          `${service.name} (${service.id}) has artwork but is also listed in WITHOUT_ARTWORK — ` +
            `remove one of the two`,
        ).toBe(false);
      } else {
        expect(
          declaredNone,
          `${service.name} (${service.id}) resolves to no artwork and is not listed in ` +
            `WITHOUT_ARTWORK in lib/provider-logos.tsx, so nobody decided it should be a letter`,
        ).toBe(true);
        expect(
          mark.badge.letter.trim(),
          `${service.name} (${service.id}) resolves to no artwork and no letter — an empty square`,
        ).toHaveLength(1);
      }
    }
  });

  it('gives artwork to exactly the six Simple Icons carries', () => {
    const withArt = STREAMING_SERVICES.filter((s) => providerMark(s.id).logo).map((s) => s.id);
    expect(withArt.sort()).toEqual([...WITH_ARTWORK].sort());
  });

  /**
   * Disney+ has no Simple Icons entry under any slug, and nothing may be drawn
   * in its place. A letter on Disney blue claims nothing; a home-made logo is a
   * fake mark and somebody else's trademark.
   */
  it('keeps the Disney+ letter, deliberately', () => {
    const mark = providerMark('disney-plus');
    expect(mark.logo, 'Disney+ has artwork — where did it come from?').toBeUndefined();
    expect(WITHOUT_ARTWORK['disney-plus'], 'Disney+ has no recorded reason').toBeTruthy();
    expect(mark.badge.letter).toBe('D');
  });

  /**
   * Prime Video was in Simple Icons until v15 removed every Amazon brand
   * (simple-icons PR #13056). jsDelivr's `@latest` URL still answers 200 with
   * the stale 14.x file, which is how it nearly got shipped. Same rule as
   * Disney+.
   */
  it('keeps the Prime Video letter, because Simple Icons removed the artwork', () => {
    const mark = providerMark('prime-video');
    expect(mark.logo, 'Prime Video has artwork — check simple-icons still carries it').toBeUndefined();
    expect(WITHOUT_ARTWORK['prime-video'], 'Prime Video has no recorded reason').toBeTruthy();
    expect(mark.badge.letter).toBe('P');
  });

  it('only excuses services that exist', () => {
    const ids = new Set(STREAMING_SERVICES.map((s) => s.id));
    for (const [id, reason] of Object.entries(WITHOUT_ARTWORK)) {
      expect(ids.has(id), `WITHOUT_ARTWORK names "${id}", which is not a streaming service`).toBe(true);
      expect(reason.trim().length, `${id} is excused with no reason`).toBeGreaterThan(0);
    }
  });

  /**
   * One brand hex per service. The artwork's tile reads its colour from the
   * same table as the letter, so the square is the same colour whether or not
   * the logo is there.
   */
  it('draws the artwork on the same brand colour the letter uses', () => {
    for (const service of STREAMING_SERVICES) {
      const mark = providerMark(service.id);
      if (!mark.logo) continue;
      expect(mark.logo.color, `${service.name}'s logo tile is not its brand colour`).toBe(
        mark.badge.color,
      );
    }
  });

  /**
   * Crunchyroll's moon on `#F47521` has the same problem its letter did: white
   * is 2.83:1. The ink rule is the letter's rule, applied to the glyph.
   */
  it('inks Crunchyroll\'s logo in near-black, like its letter', () => {
    const mark = providerMark('crunchyroll');
    expect(mark.logo).toBeDefined();
    expect(mark.ink).toBe('#101014');
  });
});
