import type { WatchOn } from '@astral/uadp-core';

// ---------------------------------------------------------------------------
// Where a watch action may point: licensed distributors, and nothing else
//
// The clone repositories in this space (gogoanime / zoro-style wrappers,
// Consumet-style aggregators) hand back stream URLs from sites that hold no
// licence. This service never does, and the way that is guaranteed is not a
// policy in a README but the shape of this file: a watch link is produced
// ONLY by `licensedWatchOn`, `licensedWatchOn` produces one ONLY for a host
// on the list below, and the list names rights holders and their licensed
// distributors. There is no field in any object this service emits that can
// carry a stream URL (`playback.mode` is always `origin`; `url` and
// `embed_url` are never set), so a future "just this one source" has no slot
// to go in without editing the protocol type.
//
// AniList's `externalLinks` of type `STREAMING` are curated by its
// moderators to official distributors already, and in every probe on
// 2026-10-12 they were (Crunchyroll, Netflix, Hulu, Prime Video, Disney+,
// Bilibili TV, iQ, YouTube). The allowlist exists so that this property
// belongs to our code rather than to a third party's moderation queue: if a
// pirate host ever reaches AniList's data, it reaches no one through here.
//
// Matching is by registrable host, not by AniList's `site` label, because a
// label is a string a moderator typed and a host is where the link goes.
// `http://` links (AniList's `streamingEpisodes` still carry some) are
// upgraded to `https://`; every host here serves it.
// ---------------------------------------------------------------------------

export interface Distributor {
  /** Registrable host; subdomains match. */
  host: string;
  /** The word on the button: "Watch on Crunchyroll". */
  name: string;
}

export const LICENSED_DISTRIBUTORS: readonly Distributor[] = [
  { host: 'crunchyroll.com', name: 'Crunchyroll' },
  { host: 'netflix.com', name: 'Netflix' },
  { host: 'hulu.com', name: 'Hulu' },
  { host: 'primevideo.com', name: 'Prime Video' },
  { host: 'amazon.com', name: 'Prime Video' },
  { host: 'disneyplus.com', name: 'Disney+' },
  { host: 'hidive.com', name: 'HIDIVE' },
  { host: 'youtube.com', name: 'YouTube' },
  { host: 'bilibili.tv', name: 'Bilibili' },
  { host: 'bilibili.com', name: 'Bilibili' },
  { host: 'iq.com', name: 'iQIYI' },
  { host: 'max.com', name: 'Max' },
  { host: 'hbomax.com', name: 'Max' },
  { host: 'tv.apple.com', name: 'Apple TV' },
  { host: 'tubitv.com', name: 'Tubi' },
  { host: 'adultswim.com', name: 'Adult Swim' },
  { host: 'animationdigitalnetwork.com', name: 'ADN' },
  { host: 'animationdigitalnetwork.fr', name: 'ADN' },
  { host: 'laftel.net', name: 'Laftel' },
  { host: 'aniplustv.com', name: 'Aniplus' },
  { host: 'wakanim.tv', name: 'Wakanim' },
];

function hostMatches(host: string, registrable: string): boolean {
  return host === registrable || host.endsWith(`.${registrable}`);
}

/**
 * The distributor a URL belongs to, or `undefined` when it belongs to none
 * on the list — which, for this service, means the link does not exist.
 */
export function distributorOf(url: string): Distributor | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  const host = parsed.hostname.toLowerCase();
  return LICENSED_DISTRIBUTORS.find((d) => hostMatches(host, d.host));
}

/**
 * A `watch_on` entry for a licensed page, or `undefined`. The only function
 * in this service that makes one.
 */
export function licensedWatchOn(url: string): WatchOn | undefined {
  const d = distributorOf(url);
  if (!d) return undefined;
  const upgraded = new URL(url);
  upgraded.protocol = 'https:';
  return { url: upgraded.toString(), name: d.name };
}
