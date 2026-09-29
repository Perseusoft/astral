/**
 * What a service said about itself, read off a transport result (§18, §20.3).
 *
 * Every transport that fetches from a UADP service ends up at the same call:
 * `dataStore.addRawData(...)`, with a bag of manifest-derived blocks as its
 * last argument. Two transports reach it — the gateway's `/v1/chat`, whose
 * results are plain JSON, and the Tauri `agent:action_result` event, whose
 * results are built in Rust — and each has more than one call site.
 *
 * That bag is assembled here rather than at each of those sites, because the
 * history of this seam is a history of fields that arrive and are never read.
 * `navigation` and `i18n` sat unread; then `languages.content`; then
 * `mark_url`, which the Rust agent resolves through the gateway and emits on
 * every result, while the desktop drew a monogram anyway because only one of
 * the four readers looked for it — and that one accepted only the gateway's
 * spelling of it. A single reader cannot fall behind a subset of its call
 * sites.
 *
 * Nothing here fetches anything and nothing here is about presentation. It is
 * a boundary: untyped JSON from two runtimes on one side, the store's shapes
 * on the other.
 */

import { GATEWAY_URL } from './content-language';
import type { ServiceMapBlocks } from '../store/data';

/**
 * The one shape a brand mark may reach an `<img>` in: an absolute http(s) URL.
 *
 * Deliberately the same rule as `AstralMind::absolute_mark_url` in
 * `agent_runtime/mind.rs`, down to the branches — strict on emission, tolerant
 * on receipt. Two transports put two spellings of the same value on the wire:
 * Rust resolves the gateway's answer to an absolute URL before it emits, while
 * the gateway's chat path forwards the root-relative `/v1/mark/<key>` it
 * serves. Joining that second form to the gateway's own address cannot produce
 * anything but the gateway's own origin, so accepting it costs nothing; a
 * client that drew a monogram because two halves of one system disagreed about
 * a leading slash would be a silent failure of exactly the kind this module
 * exists to stop.
 *
 * Everything else is refused, and refused means `undefined` rather than an
 * empty string: the key must be ABSENT, because the store reads a present key
 * as "the transport told me" and would overwrite a good mark with a blank one.
 * Empty and whitespace are not URLs. A bare filename is not one either, and
 * resolving it against anything would be this client inventing an address.
 * `//host` is refused because its scheme is inherited rather than stated, and
 * `data:` and `javascript:` are refused because a scheme that is not http(s)
 * must never reach an `<img>` — the final parse below is what guarantees that,
 * whatever the branches above let through.
 *
 * Note what is NOT resolved here, ever: the service's own `brand.mark.path`.
 * Loading a publisher-controlled URL per render reports the reader to the
 * publisher on every paint, which is why the gateway fetches those bytes once,
 * beside the manifest read, and serves them from its own origin.
 */
export function absoluteMarkUrl(
  raw: unknown,
  gatewayBase: string = GATEWAY_URL,
): string | undefined {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value.length === 0) return undefined;

  let candidate: string;
  if (value.startsWith('http://') || value.startsWith('https://')) {
    candidate = value;
  } else if (value.startsWith('/') && !value.startsWith('//')) {
    candidate = `${gatewayBase.replace(/\/+$/, '')}${value}`;
  } else {
    return undefined;
  }

  // The last word on the scheme. The branches above decide which spellings this
  // client understands; this decides what may become an image source, and it
  // holds even if a branch is added carelessly later.
  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** The manifest-derived keys a transport result may carry, as they are on the wire. */
export interface ServiceResultBlocks {
  navigation?: unknown;
  i18n?: unknown;
  content_languages?: unknown;
  mark_url?: unknown;
}

/**
 * The store's map bag, built from one service result.
 *
 * Absence is meaningful and is preserved: a key the result did not carry is
 * omitted rather than set to `undefined`, because the store treats a present
 * key as a statement and an absent one as "not told". A service that publishes
 * no navigation and a transport that forwards none are different facts, and
 * only the first should blank a panel's menu.
 *
 * `navigation` and `i18n` are forwarded verbatim — they are the manifest's own
 * blocks and the renderer parses them. `content_languages` is checked for shape
 * because the store types it as a list of tags and hands it straight to the
 * menu.
 */
export function serviceMapFrom(
  result: ServiceResultBlocks | null | undefined,
  gatewayBase: string = GATEWAY_URL,
): ServiceMapBlocks {
  if (!result) return {};

  const markUrl = absoluteMarkUrl(result.mark_url, gatewayBase);
  const languages = result.content_languages;
  const contentLanguages =
    Array.isArray(languages) && languages.every((tag) => typeof tag === 'string')
      ? (languages as readonly string[])
      : undefined;

  return {
    ...(result.navigation !== undefined ? { navigation: result.navigation } : {}),
    ...(result.i18n !== undefined ? { i18n: result.i18n } : {}),
    ...(contentLanguages !== undefined ? { contentLanguages } : {}),
    ...(markUrl !== undefined ? { markUrl } : {}),
  };
}
