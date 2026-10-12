import { z } from 'zod';
import { closed } from './compat';

// ---------------------------------------------------------------------------
// Playback — how a media item can be watched (UADP_Channel.md §3)
//
// A service that wants to be a TV channel publishes a catalog; a client that
// wants to be a TV plays what the catalog says. Between the two sits one
// question the protocol had no word for: HOW is this item watched? Until now
// `uadp:media_item` carried `embed_url` (what prism reads off a YouTube page)
// and nothing else, so a client could not tell a clear HLS stream it may play
// in `<video>` from a provider iframe it must frame, nor either of those from
// the case that started this work: an item whose rights holder streams it
// only through its own player, with a CDM this webview does not have
// (Astral_Streaming_DRM.md). The third case is not an error. "Watch this on
// Crunchyroll" is a correct, complete answer, and a client must be able to
// give it without guessing.
//
// So the block has three modes and one invariant:
//
//   - `stream`: a URL the client plays itself — HLS, DASH or a file. If the
//     stream is encrypted, `drm.systems` names the key systems that decrypt
//     it, and a client with none of them does NOT show a black rectangle: it
//     falls to the floor.
//   - `embed`: a provider iframe. The client frames it only for a provider it
//     knows (CSP `frame-src`, the loopback referer trick in `embed.rs`), and
//     the provider's own player decides everything after that.
//   - `origin`: only watchable on the origin service. Nothing to play; a link
//     to follow.
//
// The invariant is `watch_on`: REQUIRED in every mode, the human page where
// this item can be watched. It is the floor every richer mode degrades to —
// an unknown mode word, a DRM system the device lacks, a provider the client
// has no table for — all end at "watch on X", which is what §23 asks of every
// vocabulary: a key or a word a client does not know costs that word, never
// the object.
//
// `mode` is therefore OPTIONAL on the wire and absent means `origin`. That is
// the §23.7 rule applied on purpose: a closed list that wants to grow should
// grow on an optional key, so that a fourth mode some day costs a deployed
// client the richer path and not the item.
//
// `playhead` exists for one feature: true picture-in-picture is a separate
// always-on-top window, and a separate window is a separate webview, so
// handing a playing video to it means recreating the player and seeking to
// where it was. For `stream` the client owns `<video>.currentTime` and that
// is always possible. For `embed` it is possible only when the provider's
// player exposes its position over `postMessage` (YouTube's IFrame Player
// API, Vimeo's Player.js) AND the client speaks that dialect. A service says
// `playhead: "readable"` when its player does; the client's own capability
// table says whether it can read it. Only when both agree does a client
// promise the user that popping the video out will not restart it. It is
// cheap to say now and expensive to retrofit: the sentence "this will restart
// from the beginning" has to be available BEFORE the click.
// ---------------------------------------------------------------------------

/** Longest lists and strings the block may carry. A client MAY be stricter, never laxer. */
export const PLAYBACK_FLOOR = {
  watch_on_max: 8,
  drm_systems_max: 8,
  url_chars_max: 2048,
  name_chars_max: 64,
  token_chars_max: 32,
} as const;

export type PlaybackFloor = typeof PLAYBACK_FLOOR;

const HttpUrlSchema = z
  .string()
  .min(1)
  .max(PLAYBACK_FLOOR.url_chars_max)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'a playback URL is an absolute http(s) URL');

/**
 * `widevine`, `fairplay`, `playready`, `clearkey`, `youtube`, `vimeo`: a
 * token, never free text. Tokens here are deliberately NOT a closed list.
 * The client matches them against what its own capability probe can do
 * (`apps/desktop/src/lib/drm-capability.ts`, the embed provider table), and a
 * token it does not recognise simply does not match — the item falls to the
 * floor. A closed enum would make every new key system or provider a flag
 * day, and §23's `readBlock` cannot read past an unknown word inside an
 * array (a list of words is the one shape it leaves alone).
 */
const TokenSchema = z
  .string()
  .min(1)
  .max(PLAYBACK_FLOOR.token_chars_max)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "a token like widevine or youtube: a short name, not an EME key-system id");

/** The registered DRM system tokens. Others may appear; a client ignores what it cannot match. */
export const DRM_SYSTEMS = ['widevine', 'playready', 'fairplay', 'clearkey'] as const;

/**
 * How the item is watched. Absent means `origin`: the floor, and the word a
 * client at an older vocabulary reads when a newer one arrives (§23.7).
 */
export const PlaybackModeSchema = z.enum(['stream', 'embed', 'origin']);
export type PlaybackMode = z.infer<typeof PlaybackModeSchema>;

/** Container of a `stream`. Absent: the client sniffs from the URL and Content-Type. */
export const StreamFormatSchema = z.enum(['hls', 'dash', 'file']);
export type StreamFormat = z.infer<typeof StreamFormatSchema>;

/**
 * Whether the position of an `embed` can be read back out of the provider's
 * player. `readable`: the provider exposes it (over `postMessage`) and a
 * client with the matching dialect can recreate the player at that position
 * in another webview. `opaque` (and absent): it cannot, and a handoff
 * restarts the video. Only meaningful on `embed`: a `stream` is always
 * readable because the client owns the element, and an `origin` has no
 * player here at all.
 */
export const PlayheadSchema = z.enum(['readable', 'opaque']);
export type Playhead = z.infer<typeof PlayheadSchema>;

/**
 * Why an item is `origin` only, when the service wants to say. `drm`: the
 * stream exists but needs a CDM; `licensing`: the rights holder does not
 * allow third-party playback (the Crunchyroll / Netflix case); `no_embed`:
 * the service simply has no embeddable player. Optional, so the list can grow.
 */
export const OriginReasonSchema = z.enum(['drm', 'licensing', 'no_embed']);
export type OriginReason = z.infer<typeof OriginReasonSchema>;

/** One place a human can watch the item: a page and the name to put on the button. */
export const WatchOnSchema = closed({
  url: HttpUrlSchema,
  name: z.string().min(1).max(PLAYBACK_FLOOR.name_chars_max),
});
export type WatchOn = z.infer<typeof WatchOnSchema>;

/**
 * The stream is encrypted and one of these key systems decrypts it. Presence
 * is the mark: a client that can create MediaKeys for none of them treats the
 * item as `origin` and says so — `requestMediaKeySystemAccess()` resolving is
 * not evidence, `createMediaKeys()` succeeding is (Astral_Streaming_DRM.md).
 * No licence URL here: the licence exchange is between the player and the
 * rights holder, and a protocol field for it would be a promise this client
 * cannot keep on the platforms it ships on.
 */
export const DrmSchema = closed({
  systems: z.array(TokenSchema).min(1).max(PLAYBACK_FLOOR.drm_systems_max),
});
export type Drm = z.infer<typeof DrmSchema>;

export const PlaybackSchema = closed({
  mode: PlaybackModeSchema.optional(),
  /** `stream`: what the client plays. */
  url: HttpUrlSchema.optional(),
  format: StreamFormatSchema.optional(),
  drm: DrmSchema.optional(),
  /** `stream`: a live broadcast rather than on demand — no duration, no seeking past the edge. */
  live: z.boolean().optional(),
  /** `embed`: what the client frames. */
  embed_url: HttpUrlSchema.optional(),
  /** `embed`: which provider's player this is, so the client can decide whether to frame it and how to talk to it. */
  provider: TokenSchema.optional(),
  playhead: PlayheadSchema.optional(),
  /** `origin`: why, when the service wants to say. */
  reason: OriginReasonSchema.optional(),
  /** Every mode: where a human watches it. The floor. First entry is preferred. */
  watch_on: z.array(WatchOnSchema).min(1).max(PLAYBACK_FLOOR.watch_on_max),
}).superRefine((p, ctx) => {
  // A mode and the URL it needs are one statement: `stream` without `url` is
  // not a stream, and a client that framed `watch_on[0].url` in its place
  // would be guessing. These two are the whole of what both readers reject;
  // every other combination has a reading (§23.1).
  if (p.mode === 'stream' && !p.url) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['url'], message: 'mode "stream" needs url' });
  }
  if (p.mode === 'embed' && !p.embed_url) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['embed_url'], message: 'mode "embed" needs embed_url' });
  }
});

export type Playback = z.infer<typeof PlaybackSchema>;

// ---------------------------------------------------------------------------
// Resolution — what THIS client does with a playback block
// ---------------------------------------------------------------------------

/**
 * What the client in front of the user can actually do. The protocol block is
 * a service's statement; this is the client's. Resolution is where the two
 * meet, and the client's word wins on every row, because the service cannot
 * know which webview it is talking to.
 */
export interface PlaybackCapabilities {
  /**
   * Key systems for which this client has CREATED MediaKeys, not merely been
   * granted access. From `drm-capability.ts` on the desktop. Empty on every
   * WKWebView today.
   */
  drm: readonly string[];
  /** Embed providers the client can frame (it has a CSP entry and, where needed, an http origin for the referer). */
  providers: readonly string[];
  /** Subset of `providers` whose player position the client can read and restore over `postMessage`. */
  playhead_providers: readonly string[];
  /**
   * Name the provider of an `embed_url` the service did not label, from the
   * client's own host table. Absent: an unlabelled embed is not framed.
   */
  providerFor?: (embedUrl: string) => string | undefined;
}

/**
 * The decision, with the reason, in the shape a player panel consumes. Every
 * variant carries `watch_on` so the "open on X" affordance never depends on
 * the mode. `resumable` is the picture-in-picture promise: `true` means a
 * handoff to another webview can continue from the current position; `false`
 * means the user should be told it will restart BEFORE they ask for it.
 */
export type ResolvedPlayback =
  | { mode: 'stream'; url: string; format?: StreamFormat; live: boolean; resumable: true; watch_on: WatchOn[] }
  | { mode: 'embed'; embed_url: string; provider: string; resumable: boolean; watch_on: WatchOn[] }
  | {
      mode: 'origin';
      watch_on: WatchOn[];
      /** The service's reason, or the client's when the client is the one who could not (`drm`, `no_embed`). */
      reason?: OriginReason;
      /** `true` when the service offered a richer mode and this client could not take it. The UI says so. */
      downgraded: boolean;
    };

/**
 * Decide how this client plays a block. Pure: the same block and the same
 * capabilities give the same answer, so a panel can call it on every render.
 *
 * `stream` with `drm`: playable only if at least one declared system is one
 * the client has created MediaKeys for; otherwise `origin` with `reason:
 * "drm"`, downgraded. `embed`: framed only for a provider the client knows,
 * by label or by its own host table; otherwise `origin` with `reason:
 * "no_embed"`, downgraded. The position is resumable only when the service
 * said `readable` AND the client can read that provider — either alone is a
 * claim about a conversation the other party is not in.
 */
export function resolvePlayback(p: Playback, caps: PlaybackCapabilities): ResolvedPlayback {
  const watch_on = p.watch_on;
  const mode = p.mode ?? 'origin';

  if (mode === 'stream' && p.url) {
    if (p.drm) {
      const canDecrypt = p.drm.systems.some((s) => caps.drm.includes(s));
      if (!canDecrypt) return { mode: 'origin', watch_on, reason: 'drm', downgraded: true };
    }
    return {
      mode: 'stream',
      url: p.url,
      ...(p.format === undefined ? {} : { format: p.format }),
      live: p.live === true,
      resumable: true,
      watch_on,
    };
  }

  if (mode === 'embed' && p.embed_url) {
    const provider = p.provider ?? caps.providerFor?.(p.embed_url);
    if (provider === undefined || !caps.providers.includes(provider)) {
      return { mode: 'origin', watch_on, reason: 'no_embed', downgraded: true };
    }
    const resumable = p.playhead === 'readable' && caps.playhead_providers.includes(provider);
    return { mode: 'embed', embed_url: p.embed_url, provider, resumable, watch_on };
  }

  return {
    mode: 'origin',
    watch_on,
    ...(p.reason === undefined ? {} : { reason: p.reason }),
    downgraded: false,
  };
}

// ---------------------------------------------------------------------------
// Legacy bridge — the `embed_url` prism already emits
// ---------------------------------------------------------------------------

/**
 * The shape `crates/prism` emits for a video page today: `embed_url` from
 * `og:video` / `VideoObject.embedUrl`, and a canonical link. No `playback`
 * block, because the block did not exist when prism shipped and prism reads
 * what a page declares, not what this spec would like it to say.
 */
export interface LegacyEmbedItem {
  embed_url?: string;
  links?: readonly { rel: string; href: string }[];
  id?: string;
  site_name?: string;
}

/**
 * Lift a legacy item into a `playback` block, or `undefined` when there is
 * nothing to lift. `embed_url` becomes an `embed` with no provider label —
 * the client's host table decides whether it is framed — and the canonical
 * link (or the id, which for a derived object is its URL) becomes
 * `watch_on`. `playhead` is left absent: prism cannot know, and absent reads
 * as `opaque`, which is the honest default for a player nobody has
 * described.
 */
export function playbackFromLegacy(item: LegacyEmbedItem): Playback | undefined {
  if (!item.embed_url) return undefined;
  const canonical = item.links?.find((l) => l.rel === 'canonical')?.href ?? item.id;
  if (!canonical || !/^https?:\/\//i.test(canonical)) return undefined;
  let name: string;
  try {
    name = item.site_name ?? new URL(canonical).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
  const candidate = { mode: 'embed', embed_url: item.embed_url, watch_on: [{ url: canonical, name }] };
  const parsed = PlaybackSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The block a client reads for an item: the published one when there is one,
 * the lifted legacy one otherwise, `undefined` when the item is not watchable
 * anywhere this client can name. A published block wins even when `embed_url`
 * is also present, because the block is the service's statement and the
 * legacy field is prism's.
 */
export function playbackOf(item: LegacyEmbedItem & { playback?: Playback }): Playback | undefined {
  return item.playback ?? playbackFromLegacy(item);
}
