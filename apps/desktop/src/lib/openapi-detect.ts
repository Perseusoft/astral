/**
 * OpenAPI / Swagger detection (#210): the pure part. Given a tab's URL, title and network log, which
 * URLs might be the API description? Nothing here fetches; the store confirms a candidate with
 * `requests_openapi_preview`.
 */

import type { NetRequest } from './commands';

/** A URL that very likely serves an OpenAPI / Swagger JSON document. */
const SPEC_PATHS: readonly RegExp[] = [
  /\/(?:openapi|swagger)[\w.-]*\.json$/i,
  /\/(?:openapi|swagger)\/[\w.-]+\.json$/i,
  /\/v[23]\/api-docs(?:\/[\w.-]+)?$/i,
  /\/api-docs$/i,
];

/** A page that is probably Swagger UI / Scalar / Redoc / RapiDoc. */
const DOCS_PATH = /(?:^|\/)(?:docs|swagger-ui|swagger|redoc|scalar|rapidoc|api-docs|api-reference|reference)(?:\/|\.html|$)/i;
const DOCS_TITLE = /swagger ui|redoc|scalar|rapidoc|api reference|openapi/i;
/** A real docs-UI signal: only then are the well-known paths guessed. A `/docs/` path is not one. */
const DOCS_UI_TITLE = /swagger ui|redoc|scalar|rapidoc/i;

/**
 * A path that names a docs UI (Swagger UI, Redoc, Scalar, RapiDoc). A docs page's title is set by
 * script after the load and the tab may not carry it yet, so on a loopback or private origin, where
 * a guess costs nothing until the user clicks, this path is a signal too. Plain `/docs` counts here.
 */
const DOCS_UI_PATH = /(?:^|\/)(?:docs|swagger-ui|swagger|redoc|scalar|rapidoc|api-docs|api-reference)(?:\/|\.html|$)/i;

/** Does the page's title say it is Swagger UI, Redoc, Scalar or RapiDoc? */
export const hasDocsUiSignal = (title?: string): boolean => DOCS_UI_TITLE.test(title ?? '');

/**
 * A loopback or private-network host: localhost, 127.x, ::1, 10.x, 192.168.x, 172.16-31.x, *.local.
 * Astral never fetches such an origin without a click (the native confirmation may show).
 */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1' || h === '::' || h === '0.0.0.0') return true;
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return h.includes(':');
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** Is this URL's host loopback or private? Unparseable counts as private. */
export function isPrivateUrl(url: string): boolean {
  const u = parse(url);
  return !u || isPrivateHost(u.hostname);
}

/** Where well-known frameworks serve the spec, tried on a docs page whose log shows none. */
export const WELL_KNOWN_SPEC_PATHS: readonly string[] = ['/openapi.json', '/swagger.json', '/v3/api-docs'];

/** The first bytes of a JSON document that has a top-level `openapi` or `swagger` key. */
const SPEC_HEAD = /^\s*\{[\s\S]{0,600}?"(?:openapi|swagger)"\s*:/;

export const MAX_CANDIDATES = 4;

export interface SpecCandidate {
  url: string;
  /** On the page's own origin: Astral may fetch it without the loopback confirmation. */
  sameOrigin: boolean;
  /** A well-known path nobody showed us (only tried on a page whose title says Swagger UI, Redoc, Scalar or RapiDoc). */
  guess: boolean;
}

function parse(url: string | null | undefined): URL | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

export const isSpecUrl = (url: string): boolean => {
  const u = parse(url);
  return !!u && SPEC_PATHS.some((re) => re.test(u.pathname));
};

export const isDocsPage = (url: string, title?: string): boolean => {
  const u = parse(url);
  return !!u && (DOCS_PATH.test(u.pathname) || DOCS_TITLE.test(title ?? ''));
};

/** Does this text start like an OpenAPI / Swagger JSON document? */
export const looksLikeOpenApiText = (text: string | undefined): boolean => !!text && SPEC_HEAD.test(text);

/**
 * A pasted text that is an OpenAPI / Swagger document: JSON with a top-level `openapi` or `swagger`
 * key. A curl command, a HAR or a single request is not.
 */
export function isOpenApiText(text: string): boolean {
  const s = text.trim();
  if (!s.startsWith('{')) return false;
  try {
    const v: unknown = JSON.parse(s);
    return !!v && typeof v === 'object' && !Array.isArray(v) && ('openapi' in v || 'swagger' in v);
  } catch {
    // Too big or cut: the head still says what it is.
    return looksLikeOpenApiText(s);
  }
}

/** A pasted line that is only an http(s) URL. */
export function pastedUrl(text: string): string | null {
  const s = text.trim();
  return /^\S+$/.test(s) && parse(s) ? s : null;
}

const SPEC_KINDS = new Set(['fetch', 'xhr', 'document', 'other']);
const ok = (r: NetRequest): boolean => !r.pending && !r.failed && r.status !== undefined && r.status >= 200 && r.status < 300;

/**
 * Where the tab's API description might be, best first, at most `MAX_CANDIDATES`.
 *
 *  1. The tab URL itself, when its path is a spec path or its logged body is an OpenAPI document.
 *  2. On a docs page: GET responses in the log that are spec paths or have an OpenAPI body (the
 *     newest first), then, only when the title says Swagger UI, Redoc, Scalar or RapiDoc, the
 *     well-known paths on the page's origin (or, on a loopback / private origin, when the path is
 *     `/docs`, `/swagger-ui`, `/redoc`, `/scalar`...: the title may not be set yet).
 *
 * Any other page has no candidates: nothing is fetched while browsing.
 */
export function specCandidates(args: { pageUrl: string | null | undefined; title?: string; requests?: readonly NetRequest[] }): SpecCandidate[] {
  const page = parse(args.pageUrl);
  if (!page) return [];
  const requests = args.requests ?? [];
  const out: SpecCandidate[] = [];
  const seen = new Set<string>();
  const add = (url: string, guess = false): void => {
    const u = parse(url);
    if (!u) return;
    u.hash = '';
    const key = u.href;
    if (seen.has(key) || out.length >= MAX_CANDIDATES) return;
    seen.add(key);
    out.push({ url: key, sameOrigin: u.origin === page.origin, guess });
  };

  const self = (r: NetRequest): boolean => {
    const u = parse(r.url);
    if (!u) return false;
    u.hash = '';
    const p = new URL(page.href);
    p.hash = '';
    return u.href === p.href;
  };
  if (isSpecUrl(page.href) || requests.some((r) => ok(r) && self(r) && looksLikeOpenApiText(r.responseBodyPreview))) add(page.href);
  if (out.length) return out;

  if (!isDocsPage(page.href, args.title)) return [];
  const get = requests.filter((r) => r.method.toUpperCase() === 'GET' && SPEC_KINDS.has(r.kind) && ok(r));
  const newestFirst = [...get].sort((a, b) => b.startTs - a.startTs);
  for (const r of newestFirst) if (isSpecUrl(r.url) || looksLikeOpenApiText(r.responseBodyPreview)) add(r.url);
  const privateDocsPath = isPrivateHost(page.hostname) && DOCS_UI_PATH.test(page.pathname);
  if (out.length === 0 && (hasDocsUiSignal(args.title) || privateDocsPath)) for (const p of WELL_KNOWN_SPEC_PATHS) add(`${page.origin}${p}`, true);
  return out;
}
