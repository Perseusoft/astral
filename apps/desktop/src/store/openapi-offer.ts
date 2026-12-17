/**
 * The "this page describes an API" offer (#210). Developer mode only.
 *
 * `detectOpenApi` runs once per finished page load (the component debounces it). Only a page that is
 * a spec URL or looks like a docs page (Swagger UI, Scalar, Redoc) does anything: it reads the
 * tab's network log (read-only, no watch) for the spec URL, then confirms a candidate with
 * `requests_openapi_preview` to get the operation count. A candidate on the page's own origin is
 * previewed at once, but only when that origin is public: a loopback or private-network origin
 * (localhost, 10.x, 192.168.x, *.local) and a candidate on another origin are offered without a
 * count and previewed when the user clicks (the click may show the native confirmation). Counts are cached per URL, and a
 * dismissal is remembered per origin until the app restarts.
 */

import { createSignal } from 'solid-js';

import { devtoolsNetworkList, requestsOpenApiPreview, type NetRequest } from '../lib/commands';
import { isDocsPage, isPrivateHost, isSpecUrl, specCandidates, type SpecCandidate } from '../lib/openapi-detect';
import { devmcpEnabled } from './devmcp';

export interface OpenApiOffer {
  /** The spec URL. */
  url: string;
  /** The page's origin: what a dismissal is remembered under. The click sends the spec URL's own origin. */
  origin: string;
  /** Operations, or null when not previewed yet (a URL on another origin). */
  count: number | null;
  /** The tab's own URL is the spec (a raw JSON page). */
  self: boolean;
  /** Only a well-known path nobody showed us: the page looks like docs, the spec is a guess. */
  guess: boolean;
}

const LOG_LIMIT = 300;

const [offers, setOffers] = createSignal<ReadonlyMap<string, OpenApiOffer>>(new Map());
const dismissed = new Set<string>();
/** Spec URL → operation count, or null when it is not a spec. */
const counts = new Map<string, number | null>();
const runs = new Map<string, number>();

/** The offer for a tab, if any. Reactive. */
export const openApiOfferOf = (tabId: string): OpenApiOffer | null => offers().get(tabId) ?? null;

function put(tabId: string, offer: OpenApiOffer | null): void {
  const map = new Map(offers());
  if (offer) map.set(tabId, offer);
  else map.delete(tabId);
  setOffers(map);
}

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

async function readLog(tabId: string): Promise<NetRequest[]> {
  try {
    const page = await devtoolsNetworkList(tabId, undefined, LOG_LIMIT);
    return Array.isArray(page?.requests) ? page.requests : [];
  } catch {
    return [];
  }
}

/** Look at the page the tab has loaded. Never throws. */
export async function detectOpenApi(tabId: string, pageUrl: string | null | undefined, title?: string): Promise<void> {
  const run = (runs.get(tabId) ?? 0) + 1;
  runs.set(tabId, run);
  const stale = (): boolean => runs.get(tabId) !== run;

  const origin = pageUrl ? originOf(pageUrl) : null;
  if (!devmcpEnabled() || !origin || origin === 'null' || dismissed.has(origin)) {
    put(tabId, null);
    return;
  }
  // Only a spec URL or a docs page is looked at. A spec URL needs no log; a docs page loaded its
  // spec through the page, so the log (read-only, newest 300 requests) says where it is.
  const direct = !!pageUrl && isSpecUrl(pageUrl);
  if (!direct && !(pageUrl && isDocsPage(pageUrl, title))) {
    put(tabId, null);
    return;
  }
  let requests: NetRequest[] = [];
  if (!direct) {
    requests = await readLog(tabId);
    if (stale()) return;
  }
  const candidates = specCandidates({ pageUrl, title, requests });
  if (candidates.length === 0) {
    put(tabId, null);
    return;
  }

  const isSelf = (u: string): boolean => u.split('#')[0] === (pageUrl ?? '').split('#')[0];
  const publicOrigin = !isPrivateHost(new URL(origin).hostname);
  let unconfirmed: SpecCandidate | undefined;
  for (const c of candidates) {
    // No fetch without a click unless it is the page's own, public origin: a native dialog must
    // never pop up on page load.
    if (!c.sameOrigin || !publicOrigin) {
      if (!unconfirmed) unconfirmed = c;
      continue;
    }
    if (!counts.has(c.url)) {
      try {
        counts.set(c.url, (await requestsOpenApiPreview({ url: c.url, fallbackOrigin: origin })).totalOperations);
      } catch {
        counts.set(c.url, null);
      }
      if (stale()) return;
    }
    const n = counts.get(c.url);
    if (typeof n === 'number' && n > 0) {
      put(tabId, { url: c.url, origin, count: n, self: isSelf(c.url), guess: c.guess });
      return;
    }
  }
  put(tabId, unconfirmed ? { url: unconfirmed.url, origin, count: null, self: isSelf(unconfirmed.url), guess: unconfirmed.guess } : null);
}

/** Hide the offer for this origin until the app restarts. */
export function dismissOpenApiOffer(tabId: string): void {
  const o = openApiOfferOf(tabId);
  if (o) dismissed.add(o.origin);
  put(tabId, null);
}

/** The user took the offer: it goes away without being remembered as a dismissal. */
export function consumeOpenApiOffer(tabId: string): void {
  put(tabId, null);
}

/** The tab is gone. */
export function forgetOpenApiTab(tabId: string): void {
  runs.delete(tabId);
  put(tabId, null);
}

export function resetOpenApiOfferForTests(): void {
  setOffers(new Map());
  dismissed.clear();
  counts.clear();
  runs.clear();
}
