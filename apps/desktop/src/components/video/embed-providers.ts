/**
 * The provider table, read from Rust. Never written down here.
 *
 * ## Why this file holds no list of providers
 *
 * The set of services the Mini TV can frame is decided in
 * `apps/desktop/src-tauri/src/embed.rs`: it is Rust that validates the video
 * id per provider, Rust that writes the wrapper HTML, Rust that sets the
 * iframe's `allow` string and Rust whose `Content-Security-Policy` names the
 * one host the wrapper may frame. A TypeScript copy of that table would be a
 * second source of truth for a security boundary, and the failure mode is
 * quiet: the frontend offers a provider the backend 404s, or worse, keeps
 * offering one Rust has removed. So the table is fetched as data, every time
 * the app starts, and this module's only job is to make that fetch loud when
 * it goes wrong.
 *
 * ## Loud, specifically
 *
 * Another agent is generalising `embed.rs` from YouTube-only into a registry
 * as this is written, which means the command name and the payload shape are
 * both *expected* rather than observed. Everything here is therefore written
 * to fail with a sentence that names the mismatch — "the provider table is
 * missing `slug`", not `undefined is not an object`. A shape change should
 * cost one readable error in the panel and one grep, not an afternoon.
 *
 * ## The two base-URL shapes
 *
 * Today `video_embed_base` returns
 * `http://127.0.0.1:<port>/embed/youtube/<token>` — provider baked into the
 * path, one route. The generalised form is documented as
 * `http://127.0.0.1:<port>/embed/<token>`, with the provider arriving as the
 * next segment. `embedUrl` accepts both and refuses anything else, so this
 * compiles and runs against either side of that merge.
 */

import { invoke } from '@tauri-apps/api/core';

/**
 * The Tauri command expected to return the provider table.
 *
 * A guess at the time of writing — see the module note. Named as a constant so
 * that reconciling it with Rust is a one-line edit and so the error message
 * can quote it.
 */
export const PROVIDER_TABLE_COMMAND = 'video_embed_providers';

/** One framable service, as Rust describes it. */
export interface EmbedProvider {
  /** Registry key and the path segment: `youtube`, `vimeo`, … */
  slug: string;
  /** Name for the UI. Not translated — it is a brand. */
  displayName: string;
  /**
   * Width ÷ height. `16 / 9` for almost everything; vertical shorts are `9/16`.
   * Normalised to a number here even when Rust sends `"16:9"`.
   */
  aspectRatio: number;
  /** Can this provider carry a live stream? Changes what the seek bar claims. */
  liveCapable: boolean;
  /**
   * The iframe `allow` string Rust wants on this provider's frame.
   *
   * Read from the table rather than hardcoded because it is a permission
   * grant: `encrypted-media` to a provider that does not need it is a
   * capability handed out for nothing, and `picture-in-picture` *missing* is
   * why a provider's own PiP button silently does nothing. Rust owns that
   * decision per provider.
   */
  allow?: string;
}

/** Thrown when the table cannot be trusted. Carries a sentence for the panel. */
export class ProviderTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderTableError';
  }
}

/**
 * The widest aspect ratio worth believing.
 *
 * A ratio outside this range is a unit mix-up (a percentage, a height/width
 * inversion, a `0`), and honouring it would collapse the player to a line.
 * Clamped rather than rejected: a wrong shape is survivable, a missing
 * provider is not.
 */
const MIN_ASPECT = 0.25;
const MAX_ASPECT = 4;
/** What a provider gets when Rust did not say. The overwhelming default. */
export const DEFAULT_ASPECT_RATIO = 16 / 9;

/**
 * Parse one row, accepting both snake_case and camelCase.
 *
 * The repo's other Tauri payloads are snake_case (`ModelInfo.requires_api_key`),
 * so that is read first — but serde's `rename_all = "camelCase"` is one
 * attribute away and this costs four `??`s to survive.
 */
export function parseProvider(raw: unknown, index: number): EmbedProvider {
  if (!raw || typeof raw !== 'object') {
    throw new ProviderTableError(
      `the provider table's entry ${index} is ${raw === null ? 'null' : typeof raw}, not an object — ` +
        `\`${PROVIDER_TABLE_COMMAND}\` must return a list of provider records`,
    );
  }
  const row = raw as Record<string, unknown>;

  const slug = firstString(row.slug, row.id, row.name);
  if (!slug) {
    throw new ProviderTableError(
      `the provider table's entry ${index} has no \`slug\` — ` +
        `found keys: ${Object.keys(row).join(', ') || '(none)'}`,
    );
  }
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(slug)) {
    // The slug becomes a URL path segment on the loopback origin. Anything
    // outside this alphabet is either an escaping bug or an attempt at one.
    throw new ProviderTableError(
      `the provider table's entry ${index} has slug ${JSON.stringify(slug)}, ` +
        `which is not a lowercase path-safe identifier`,
    );
  }

  return {
    slug,
    displayName: firstString(row.display_name, row.displayName, row.label) ?? slug,
    aspectRatio: parseAspectRatio(row.aspect_ratio ?? row.aspectRatio),
    liveCapable: (row.live_capable ?? row.liveCapable) === true,
    allow: firstString(row.allow, row.iframe_allow, row.iframeAllow),
  };
}

/**
 * Accept a number (`1.777…`), a ratio string (`"16:9"`, `"16/9"`) or nothing.
 *
 * Three spellings because the Rust side has not landed and all three are
 * plausible serialisations of a ratio. Guessing wrong in a way that throws
 * would mean a shape mismatch costing the whole table; guessing wrong in a way
 * that clamps costs a letterbox.
 */
export function parseAspectRatio(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return clampAspect(value);
  }
  if (typeof value === 'string') {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
    if (match) {
      const w = Number(match[1]);
      const h = Number(match[2]);
      if (w > 0 && h > 0) return clampAspect(w / h);
    }
    const plain = Number(value);
    if (Number.isFinite(plain) && plain > 0) return clampAspect(plain);
  }
  return DEFAULT_ASPECT_RATIO;
}

function clampAspect(value: number): number {
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, value));
}

/**
 * Parse the whole table.
 *
 * An empty list is accepted and means "no provider can be framed right now",
 * which is a state the UI can say. A non-list is not: that is a contract
 * breach and it gets named.
 */
export function parseProviderTable(raw: unknown): EmbedProvider[] {
  // Tolerated because a Rust command that grows a wrapper struct
  // (`{ providers: [...] }`) is a likely and benign evolution of this API.
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { providers?: unknown }).providers)
      ? (raw as { providers: unknown[] }).providers
      : null;

  if (!list) {
    throw new ProviderTableError(
      `\`${PROVIDER_TABLE_COMMAND}\` returned ${describeShape(raw)}, expected an array of providers`,
    );
  }

  const providers = list.map(parseProvider);
  const seen = new Set<string>();
  for (const provider of providers) {
    if (seen.has(provider.slug)) {
      throw new ProviderTableError(
        `the provider table lists \`${provider.slug}\` twice — the slug is the routing key and must be unique`,
      );
    }
    seen.add(provider.slug);
  }
  return providers;
}

/**
 * The first of several candidate keys that holds a non-empty string.
 *
 * Exists because the Rust field names are not settled — see the module note.
 * Returns `undefined` rather than `''` so a `??` chain behaves.
 */
function firstString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

function describeShape(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'an array';
  return `a ${typeof value}`;
}

let tablePromise: Promise<EmbedProvider[]> | null = null;

/**
 * The provider table, fetched once per window.
 *
 * Cached because the table cannot change while the process runs — it is a
 * compile-time registry in Rust. A *failure* is not cached, on the same
 * reasoning as `lib/video-embed.ts`: the command can be missing because the
 * Rust side has not finished merging, and the next press of play is the
 * cheapest possible retry.
 */
export function embedProviders(): Promise<EmbedProvider[]> {
  tablePromise ??= invoke<unknown>(PROVIDER_TABLE_COMMAND)
    .then(parseProviderTable)
    .catch((error: unknown) => {
      tablePromise = null;
      if (error instanceof ProviderTableError) throw error;
      // A missing command arrives here as a plain string from Tauri. Wrapping
      // it names the command, which is the one fact needed to fix it.
      throw new ProviderTableError(
        `could not read the video provider table from \`${PROVIDER_TABLE_COMMAND}\`: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  return tablePromise;
}

/** Test seam, and the hook a retry button needs. */
export function resetEmbedProviders(): void {
  tablePromise = null;
}

/** Look one up, or `null` — the caller has a sentence for an unknown provider. */
export function findProvider(
  providers: readonly EmbedProvider[],
  slug: string,
): EmbedProvider | null {
  return providers.find((p) => p.slug === slug) ?? null;
}

/**
 * A video id conservative enough to become a URL path segment.
 *
 * This is *not* the real validation — Rust's per-provider check is, and it is
 * the one that matters because Rust interpolates the id into HTML. This exists
 * so that a malformed id never leaves TypeScript as a URL at all: no slashes,
 * no `..`, no whitespace, nothing percent-encoding would have to rescue. It is
 * deliberately generic rather than per-provider, because a per-provider table
 * here is the duplicated-truth problem this module exists to avoid.
 */
const SAFE_VIDEO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

export function isSafeVideoId(candidate: string): boolean {
  return SAFE_VIDEO_ID.test(candidate) && !candidate.includes('..');
}

/**
 * Build the iframe URL from the base Rust handed us.
 *
 * Returns `null` for an id this would not put in a path, and throws
 * `ProviderTableError` for a base whose shape is neither of the two documented
 * ones — because that is a Rust/TS contract break and silently returning
 * `null` would render it as "this video cannot be played", sending whoever
 * debugs it to look at the video.
 */
export function embedUrl(base: string, slug: string, videoId: string): string | null {
  if (!isSafeVideoId(videoId)) return null;
  const trimmed = base.replace(/\/+$/, '');
  const marker = '/embed/';
  const at = trimmed.lastIndexOf(marker);
  if (at < 0) {
    throw new ProviderTableError(
      `the embed base ${JSON.stringify(base)} has no \`/embed/\` segment — ` +
        `\`video_embed_base\` is expected to return http://127.0.0.1:<port>/embed/<token>`,
    );
  }
  const segments = trimmed.slice(at + marker.length).split('/').filter(Boolean);

  if (segments.length === 1) {
    // Generalised shape: /embed/<token> — the provider is ours to append.
    return `${trimmed}/${slug}/${videoId}`;
  }
  if (segments.length === 2) {
    // Legacy shape: /embed/<provider>/<token>. Honoured only for the provider
    // it was minted for; a base for `youtube` cannot play a `vimeo` id, and
    // appending one anyway would 404 with no explanation.
    const [baked] = segments;
    if (baked !== slug) {
      throw new ProviderTableError(
        `the embed base is bound to provider \`${baked}\` but \`${slug}\` was asked for — ` +
          `\`video_embed_base\` returned a per-provider base and the registry has moved on`,
      );
    }
    return `${trimmed}/${videoId}`;
  }
  throw new ProviderTableError(
    `the embed base ${JSON.stringify(base)} has ${segments.length} segments after \`/embed/\`, ` +
      `expected 1 (<token>) or 2 (<provider>/<token>)`,
  );
}

/**
 * The `allow` string for a provider's iframe.
 *
 * Falls back to the set the YouTube wrapper already ships with, because an
 * empty `allow` is not a safe default in the way it looks: it disables the
 * provider's own fullscreen and PiP buttons, which reads as a broken player
 * rather than as a tightened permission. When Rust starts sending `allow`,
 * this fallback stops being reached.
 */
export const FALLBACK_IFRAME_ALLOW =
  'autoplay; encrypted-media; fullscreen; picture-in-picture';

export function iframeAllow(provider: EmbedProvider | null | undefined): string {
  return provider?.allow?.trim() || FALLBACK_IFRAME_ALLOW;
}
