/**
 * The streaming services the menu seeds itself with — one declarative table.
 *
 * ## Why a curated list is allowed here, when `store/visited-sites.ts` says it is a lie
 *
 * That header is still right, and this table is written to stay inside it. Its
 * argument is that a grid of brand logos *claims an integration*: a Netflix row
 * sitting beside a UADP service row reads as "Astral has a Netflix connector",
 * and Astral has nothing of the kind.
 *
 * What Astral does have is three genuinely different capabilities, and the
 * defect the first version of this menu had was that it never said which was
 * which:
 *
 *  • **An app window** — `commands/streaming_app.rs` opens the service as its
 *    own chrome-less Astral window, fullscreen, on the user's existing session,
 *    with a closed list of hosts it may navigate to. **All eight** below have
 *    one, and Rust owns that table — the `id` field here is the only thing the
 *    frontend may hand it, and a Rust test fails the build if the two lists of
 *    ids drift apart.
 *  • **Mini TV** — `crates/prism/src/video.rs` owns a registry of services
 *    Astral can *frame*: it validates the id, writes the wrapper, and names the
 *    one origin the frame may load. Two of the eight below are in it.
 *  • **A browser panel** — `browser_tab_open` opens any URL as a child
 *    WKWebView with an honest Safari user agent and no allow-list. The user
 *    signs in themselves, on the service's own page, and DRM is served exactly
 *    as the service serves it.
 *
 * So every row carries `how`, and the row renders it before anything else.
 *
 * **`how` is about the Mini TV, not about the app window.** It answers "can
 * Astral frame this itself?", which is the one question of the three that
 * depends on a registry that might disagree — hence `resolvePlayback` below.
 * The app window needs no such field: it is available for every id in the
 * table, unconditionally, because Rust's table and this one are kept identical
 * by a test rather than by a flag here. The row's *primary* action is the app
 * window except where `how` is `'minitv'`, and `lib/connectors.ts` is where
 * that choice is made and tested.
 *
 * "We open the site and you sign in there" is a real capability and worth
 * offering; it is *not* the same thing as the Mini TV and *not* the same thing
 * as an app window, and the only dishonest version of this table is the one
 * that leaves the reader unable to tell.
 *
 * ## Why these eight
 *
 * They were chosen by the user, by name: the big internationals. There is no
 * cleverness in the selection and nothing here is derived — this is a seed
 * list, kept in one place precisely because it will be added to. Adding a row
 * is adding a line; `streaming-services.test.ts` is what keeps a careless one
 * from shipping.
 *
 * ## What this table does NOT decide
 *
 * It does not decide whether a Mini TV row can actually play. `providerSlugs`
 * names what it *expects* the Rust registry to carry, and `resolvePlayback`
 * checks that against the table Rust actually answered with. A row whose slug
 * has vanished from the registry says so, loudly, and falls back to the
 * browser panel — it does not keep offering a Mini TV that would 404. That is
 * the `components/video/embed-providers.ts` discipline applied one layer up:
 * the frontend keeps no second copy of a Rust-owned fact, only an expectation
 * it can be wrong about out loud.
 */

import type { EmbedProvider } from '../components/video/embed-providers';

/** How a service's video reaches the user. The first thing a row must say. */
export type PlaybackKind =
  /** Framed by the Mini TV, from Rust's video registry. */
  | 'minitv'
  /** The service's own site, in Astral's browser panel, with the user's login. */
  | 'browser';

export interface StreamingService {
  /** Stable key. Also what the mark is resolved from. */
  id: string;
  /** The brand. Never translated. */
  name: string;
  /**
   * The registrable domain the session signal is keyed by.
   *
   * One per row, and it must be the host the user actually signs in on —
   * `site_sessions` reports WebKit data records per domain, and a row keyed to
   * a marketing domain would report "never opened" about an account the user
   * uses daily.
   */
  domain: string;
  /** What the browser panel opens. Always https. */
  url: string;
  how: PlaybackKind;
  /**
   * For `how: 'minitv'`, every slug in Rust's registry that belongs to this
   * brand — primary first.
   *
   * A list rather than one string because a brand can be more than one row in
   * the registry: Twitch is `twitch` (a live channel) and `twitch_vod` (a past
   * broadcast), which are different query parameters on the same player and
   * are two rows in `video.rs` rather than one row with a guess. Claiming both
   * is also what keeps them out of "more sources", which would otherwise list
   * half of Twitch under a heading meaning "not a streaming service".
   */
  providerSlugs?: readonly string[];
}

/**
 * The seeded eight, in the order the user named them.
 *
 * Order is the order the menu draws them in and is not sorted at render time:
 * a list whose order moves is a list the user has to re-read every time.
 */
export const STREAMING_SERVICES: readonly StreamingService[] = [
  {
    id: 'netflix',
    name: 'Netflix',
    domain: 'netflix.com',
    url: 'https://www.netflix.com',
    how: 'browser',
  },
  {
    id: 'prime-video',
    name: 'Prime Video',
    domain: 'primevideo.com',
    url: 'https://www.primevideo.com',
    how: 'browser',
  },
  {
    id: 'disney-plus',
    name: 'Disney+',
    domain: 'disneyplus.com',
    url: 'https://www.disneyplus.com',
    how: 'browser',
  },
  {
    id: 'hbo-max',
    name: 'HBO Max',
    // `max.com` since the 2023 rebrand; `hbomax.com` only redirects there, and
    // a redirect leaves its data records on the destination.
    domain: 'max.com',
    url: 'https://www.max.com',
    how: 'browser',
  },
  {
    id: 'apple-tv-plus',
    name: 'Apple TV+',
    // Apple signs in on `tv.apple.com`, not on `apple.com`.
    domain: 'tv.apple.com',
    url: 'https://tv.apple.com',
    how: 'browser',
  },
  {
    id: 'crunchyroll',
    name: 'Crunchyroll',
    domain: 'crunchyroll.com',
    url: 'https://www.crunchyroll.com',
    how: 'browser',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    domain: 'youtube.com',
    url: 'https://www.youtube.com',
    how: 'minitv',
    providerSlugs: ['youtube'],
  },
  {
    id: 'twitch',
    name: 'Twitch',
    domain: 'twitch.tv',
    url: 'https://www.twitch.tv',
    how: 'minitv',
    providerSlugs: ['twitch', 'twitch_vod'],
  },
];

/** Every registry slug the table above claims for a streaming brand. */
export function claimedProviderSlugs(
  services: readonly StreamingService[] = STREAMING_SERVICES,
): ReadonlySet<string> {
  const out = new Set<string>();
  for (const service of services) {
    for (const slug of service.providerSlugs ?? []) out.add(slug);
  }
  return out;
}

/**
 * The providers nobody would call a streaming service — "more sources".
 *
 * Derived by subtraction rather than written down, so a provider Rust adds
 * tomorrow appears here on its own instead of silently vanishing from a menu
 * that lists both halves by hand.
 */
export function unclaimedProviders(
  providers: readonly EmbedProvider[],
  services: readonly StreamingService[] = STREAMING_SERVICES,
): EmbedProvider[] {
  const claimed = claimedProviderSlugs(services);
  return providers.filter((provider) => !claimed.has(provider.slug));
}

/* ────────────────────────────────────────────────────────────────────
 * What a row can actually do
 * ──────────────────────────────────────────────────────────────────── */

/**
 * How this service plays, checked against the registry Rust answered with.
 *
 * Four outcomes, and the last two are the whole reason this is a function:
 *
 *  • `browser` — the table said so, and there is nothing to check. Six rows.
 *  • `minitv` — the table claimed a slug and the registry carries it. The
 *    provider record comes back with it, because the badges the row draws
 *    (`live`, `pop-out restarts`, `borrowed id`) are the registry's own facts
 *    and must not be restated here.
 *  • `registry-unread` — the provider table has not answered yet, or failed.
 *    The row must not claim a Mini TV it cannot confirm, and must not downgrade
 *    to "browser only" either: both would be inventing an answer to a question
 *    nobody has asked yet.
 *  • `registry-missing` — the registry answered and does not carry the slug.
 *    That is a real disagreement between this table and `video.rs`, it names
 *    the slug, and the row falls back to the capability that always works.
 */
export type PlaybackResolution =
  | { kind: 'browser' }
  | { kind: 'minitv'; provider: EmbedProvider }
  | { kind: 'registry-unread' }
  | { kind: 'registry-missing'; slug: string };

export function resolvePlayback(
  service: StreamingService,
  /** `null` means the registry has not answered — not that it is empty. */
  providers: readonly EmbedProvider[] | null,
): PlaybackResolution {
  if (service.how === 'browser') return { kind: 'browser' };

  const slugs = service.providerSlugs ?? [];
  if (slugs.length === 0) {
    // A `minitv` row with nothing to look up is a table typo, not a registry
    // problem, and it is reported as the mismatch it is rather than as a
    // missing provider. `streaming-services.test.ts` makes it unshippable.
    return { kind: 'registry-missing', slug: `${service.id} (no providerSlugs declared)` };
  }
  if (providers === null) return { kind: 'registry-unread' };

  for (const slug of slugs) {
    const provider = providers.find((p) => p.slug === slug);
    if (provider) return { kind: 'minitv', provider };
  }
  return { kind: 'registry-missing', slug: slugs.join(', ') };
}
