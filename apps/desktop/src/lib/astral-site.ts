/**
 * Astral's own landing site, read the way any UADP client reads a service.
 *
 * `astral.perseusoft.tech` publishes a complete manifest at
 * `/.well-known/uadp.json` — provider, theme, navigation, i18n, declared
 * languages — and eleven UADP+JSON endpoints behind it. That makes it the only
 * service Astral can point at and say: this is not a mock, and it is not a web
 * page we are framing. The home node comes back as `uadp:knowledge_panel`,
 * `uadp:flow_step`, `uadp:feature`, `uadp:content_section` and `uadp:download`
 * objects, every one of which has a real renderer, and the panel that draws
 * them carries the publisher's name in Astral's own chrome.
 *
 * Why this fetches directly, when `lib/service-navigation.ts` says Astral does
 * not fetch service endpoints on its own initiative:
 *
 *   - That rule is about *navigation*. Activating a destination is a question
 *     about the user's intent, and the agent is the only thing that knows which
 *     service and action answer it. None of that applies here: there is no
 *     question, no routing decision and no choice of service. The origin is a
 *     compile-time constant and the node is whichever one the manifest itself
 *     calls `navigation.home`.
 *   - The alternative is to put "what is Astral?" to the agent on first launch,
 *     which spends an LLM turn, needs the gateway and a provider key to be
 *     healthy, takes seconds, and can route somewhere else entirely. A first
 *     impression may not be a coin flip.
 *   - It reaches no further. One origin, two GETs, no credentials, no token, no
 *     user data, and `connect-src https://*.perseusoft.tech` in the Tauri CSP
 *     already permits exactly this and nothing wider.
 *
 * What is deliberately NOT done here: `provider.logo_url` is not read. The brand
 * mark is loaded through the gateway's proxy everywhere else precisely so that a
 * publisher-controlled URL is not hit on every paint, and Astral's own site gets
 * no exemption from its own rule — the panel draws the monogram, which is a
 * complete lockup rather than a missing image.
 */

import { buildAcceptLanguage, primarySubtag } from '@astral/uadp-core';
import type { ContentLanguageReport, NegotiationState } from './content-language';
import type { ServiceResultBlocks } from './service-map';

/**
 * Where Astral's own site lives.
 *
 * Overridable at build time only (`VITE_ASTRAL_SITE_URL`) so a verification
 * harness can point it at a local copy of `apps/landing/public`. There is no
 * runtime setting: a first-run surface that can be aimed at an arbitrary origin
 * by anything on the page is a first-run surface that can be spoofed.
 */
export const ASTRAL_SITE_ORIGIN: string = (
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ASTRAL_SITE_URL ||
  'https://astral.perseusoft.tech'
).replace(/\/+$/, '');

/** The service id this site's panel is filed under — already its registry id. */
export const ASTRAL_SERVICE_ID = 'astral';

/** How long either request may take before the first run gives up on it. */
export const ASTRAL_SITE_TIMEOUT_MS = 12_000;

/* ────────────────────────────────────────────────────────────────────
 * Reading the manifest
 * ──────────────────────────────────────────────────────────────────── */

type Dict = Record<string, unknown>;

function asDict(value: unknown): Dict | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Dict)
    : undefined;
}

/**
 * The endpoint path of the node the manifest calls home.
 *
 * `navigation.home` names a node id; that node's `endpoint` is the path to GET.
 * Null when the manifest does not say — in which case there is nothing to fetch
 * and the first run has no business guessing a path on a publisher's behalf.
 */
export function homeEndpoint(manifest: unknown): string | null {
  const nav = asDict(asDict(manifest)?.navigation);
  if (!nav) return null;
  const home = typeof nav.home === 'string' ? nav.home : null;
  const nodes = Array.isArray(nav.nodes) ? nav.nodes : [];
  for (const raw of nodes) {
    const node = asDict(raw);
    if (!node) continue;
    if (home !== null && node.id !== home) continue;
    if (home === null && node.parent !== undefined) continue;
    const endpoint = typeof node.endpoint === 'string' ? node.endpoint.trim() : '';
    if (endpoint.length > 0) return endpoint;
  }
  return null;
}

/** `languages.content`, when the manifest declared it as a list of tags. */
export function contentLanguagesOf(manifest: unknown): readonly string[] {
  const content = asDict(asDict(manifest)?.languages)?.content;
  return Array.isArray(content) && content.every((tag) => typeof tag === 'string')
    ? (content as readonly string[])
    : [];
}

/** `languages.default`, when declared. */
function defaultLanguageOf(manifest: unknown): string | undefined {
  const value = asDict(asDict(manifest)?.languages)?.default;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** `ai_hints.rendering`, verbatim — the block the themed region is built from. */
export function renderingOf(manifest: unknown): unknown {
  return asDict(asDict(manifest)?.ai_hints)?.rendering;
}

/** `provider`, verbatim. Only `providerIdentity()` may interpret it. */
export function providerOf(manifest: unknown): unknown {
  return asDict(manifest)?.provider;
}

/**
 * The manifest blocks in the shape every other transport puts on the wire, so
 * `serviceMapFrom` is the only reader of them in the app — including this path.
 *
 * `mark_url` is absent on purpose; see the note at the top of this file.
 */
export function siteResultBlocks(manifest: unknown): ServiceResultBlocks {
  const m = asDict(manifest);
  const languages = contentLanguagesOf(manifest);
  return {
    ...(m?.navigation !== undefined ? { navigation: m.navigation } : {}),
    ...(m?.i18n !== undefined ? { i18n: m.i18n } : {}),
    ...(languages.length > 0 ? { content_languages: languages } : {}),
  };
}

/* ────────────────────────────────────────────────────────────────────
 * What came back, and in what language
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The content-language report for a fetch this client made itself (§19).
 *
 * The gateway composes this for every other panel; on this path nobody else
 * can, so it is composed here from the three facts available — what was asked
 * for, what the response said it is, and what the manifest declared the service
 * has. The states are not interchangeable and the difference is the whole point:
 *
 *   - `as_requested` — the served language is the one asked for.
 *   - `unsupported`  — the service DECLARED its languages and the user's is not
 *     among them. This is a statement about the service, and it is what lets the
 *     panel say "astral.perseusoft.tech has no Spanish, so it answered in
 *     English" instead of silently showing a Spanish reader English prose.
 *   - `fallback`     — another language came back, but the service never claimed
 *     not to have the requested one.
 *   - `unknown`      — nothing was labelled. Never upgraded to a guess.
 */
export function negotiationReport(input: {
  requested: string;
  servedHeader: string | null | undefined;
  declared: readonly string[];
  manifestDefault?: string | undefined;
}): ContentLanguageReport {
  const requested = input.requested.trim();
  const header = (input.servedHeader ?? '').trim();
  const served = header.length > 0 ? header : (input.manifestDefault ?? null);
  const declaredServed = header.length > 0;

  let state: NegotiationState;
  if (served === null) {
    state = 'unknown';
  } else if (primarySubtag(served) === primarySubtag(requested)) {
    state = 'as_requested';
  } else if (
    input.declared.length > 0 &&
    !input.declared.some((tag) => primarySubtag(tag) === primarySubtag(requested))
  ) {
    state = 'unsupported';
  } else {
    state = 'fallback';
  }

  return {
    state,
    requested: [requested],
    served,
    content_language: declaredServed ? header : null,
    served_declared: declaredServed,
    declared: input.declared.length > 0,
    accept_language: buildAcceptLanguage([requested], input.declared),
  };
}

/* ────────────────────────────────────────────────────────────────────
 * The fetch
 * ──────────────────────────────────────────────────────────────────── */

export interface AstralSiteHome {
  /** The manifest, verbatim. */
  manifest: unknown;
  /** The home node's response body, verbatim — `{ node, links, items }`. */
  body: unknown;
  /** What was asked for and what came back. */
  report: ContentLanguageReport;
}

async function getJson(
  url: string,
  acceptLanguage: string,
  timeoutMs: number,
): Promise<{ body: unknown; contentLanguage: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'Accept-Language': acceptLanguage },
      // No credentials, ever: this is a public document and a cookie jar sent
      // to it would be a tracking surface Astral opened on its own users.
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { body: await res.json(), contentLanguage: res.headers.get('content-language') };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch Astral's manifest and the page it calls home.
 *
 * Two GETs in sequence, because the second one's address is in the first one's
 * body. Throws on anything that leaves nothing to render — an unreachable host,
 * a non-200, a body that is not JSON, a manifest with no home endpoint. The
 * caller decides what to do about that, and on first run the answer is "nothing
 * visible but the welcome dialog", never a panel full of an error.
 */
export async function fetchAstralHome(
  requestedLanguage: string,
  origin: string = ASTRAL_SITE_ORIGIN,
  timeoutMs: number = ASTRAL_SITE_TIMEOUT_MS,
): Promise<AstralSiteHome> {
  const base = origin.replace(/\/+$/, '');
  // First request: the manifest has not been read yet, so there are no declared
  // tags to narrow against. The second one is sent with them.
  const firstAccept = buildAcceptLanguage([requestedLanguage]);
  const manifest = (await getJson(`${base}/.well-known/uadp.json`, firstAccept, timeoutMs)).body;

  const endpoint = homeEndpoint(manifest);
  if (endpoint === null) throw new Error('manifest declares no home endpoint');

  const declared = contentLanguagesOf(manifest);
  const accept = buildAcceptLanguage([requestedLanguage], declared);
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  // `.json` because the live site is static files behind nginx: the manifest
  // publishes `/uadp/v1/page` and the file on disk is `/uadp/v1/page.json`.
  // nginx resolves the extensionless form; a local copy of `apps/landing/public`
  // does not, so both are tried and the first that answers wins.
  const page = await getJson(`${base}${path}`, accept, timeoutMs).catch((err: unknown) =>
    path.endsWith('.json')
      ? Promise.reject(err)
      : getJson(`${base}${path}.json`, accept, timeoutMs),
  );

  return {
    manifest,
    body: page.body,
    report: negotiationReport({
      requested: requestedLanguage,
      servedHeader: page.contentLanguage,
      declared,
      manifestDefault: defaultLanguageOf(manifest),
    }),
  };
}
