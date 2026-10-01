/**
 * The one place the gateway reads a service's `/.well-known/uadp.json`.
 *
 * Two features need the manifest before a single item is rendered: language
 * negotiation needs `languages.content` (see `service-languages.ts`), and
 * attribution needs `provider` — without which the client cannot name the
 * publisher, and a client that cannot name the publisher refuses to paint that
 * service's declared surface (§17.8). They used to be one fetch that only
 * happened when a language preference travelled, which would have made a
 * service's visual identity depend on whether the user had set a language. So
 * the fetch lives here, cached once, and both callers read the same bytes.
 *
 * Failure is never fatal and never invents anything. An unreachable manifest, a
 * 404, a body that is not JSON: all of them are `null`, and each caller degrades
 * in its own conservative direction — assumed languages there, absent publisher
 * here.
 */

/**
 * Ten minutes. Long because a manifest is versioned and changes rarely; not
 * forever because a service adding Spanish, or fixing its `provider` block,
 * should not need a gateway restart to be noticed. Failures are cached for a
 * tenth of that: a service that is down must not be re-probed on every tool
 * call, and must not be written off for ten minutes either.
 */
import { LanguagesSchema, readBlock } from "@astral/uadp-core";
import { cachedMarkResolution, resolveServiceMark } from "./mark-proxy.js";

const TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 3000;
/** A manifest is a page of JSON. Anything larger is not one. */
const MAX_MANIFEST_BYTES = 512 * 1024;

interface CacheEntry {
  manifest: Record<string, unknown> | null;
  expires: number;
}

const cache = new Map<string, CacheEntry>();

export function clearServiceManifestCache(): void {
  cache.clear();
}

export interface ManifestReadOptions {
  /**
   * Re-read the manifest even when a cached copy is still fresh.
   *
   * For the one case the TTL is wrong about: the user pressed reload. A reload
   * picks up new CONTENT immediately — that request goes out every time — while
   * the manifest behind it could be up to ten minutes stale, so a service that
   * has since changed its theme, added a navigation node or gained a language
   * would keep showing the old one and the button would look broken. This is an
   * explicit human gesture, so it costs one extra request and is never the
   * default: making every turn re-read would trade a contract-with-a-version
   * for a fetch per tool call.
   */
  force?: boolean;
}

/**
 * The parsed manifest for a service base URL, or `null` when it cannot be read.
 *
 * `baseUrl` is the service root; the manifest is at `/.well-known/uadp.json`
 * beneath it (UADP autodiscovery).
 */
export async function serviceManifest(
  baseUrl: string,
  opts: ManifestReadOptions = {}
): Promise<Record<string, unknown> | null> {
  const root = baseUrl.replace(/\/$/, "");
  const cached = cache.get(root);
  if (!opts.force && cached && cached.expires > Date.now()) return cached.manifest;

  let manifest: Record<string, unknown> | null = null;
  try {
    const res = await fetch(`${root}/.well-known/uadp.json`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_MANIFEST_BYTES) throw new Error("manifest too large");
    const parsed = JSON.parse(new TextDecoder().decode(buf)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("manifest is not an object");
    }
    manifest = parsed as Record<string, unknown>;
  } catch (e) {
    console.warn(`[manifest] cannot read ${root}/.well-known/uadp.json: ${(e as Error)?.message}`);
    // A forced re-read that fails must not DESTROY what we already had. The
    // user pressed reload during a blip; answering it by forgetting the
    // publisher would strip the service of its identity and its right to paint
    // its own surface, which is a worse outcome than a manifest a few minutes
    // old. The old entry keeps its old expiry, because nothing about it changed.
    if (opts.force && cached?.manifest) return cached.manifest;
  }

  cache.set(root, { manifest, expires: Date.now() + (manifest ? TTL_MS : FAILURE_TTL_MS) });

  // The brand mark rides on THIS fetch, and only on this one (§20.3).
  //
  // Not a detail of scheduling: the whole reason a client may not resolve
  // `brand.mark.path` itself is that the request would be attributable to the
  // reader, on every render. Fetching it here — on the same cache miss, from
  // the same party, at the same moment as the manifest — means the mark
  // discloses nothing the manifest fetch had not already disclosed. It has its
  // own day-long cache inside, so a ten-minute manifest TTL does not turn into
  // 144 logo fetches a day, and it never throws: a logo is decoration and no
  // panel should fail over one.
  if (manifest) await resolveServiceMark(root, manifest);

  return manifest;
}

/**
 * Where a client may load this service's mark from, if anywhere.
 *
 * A path on Astral's own gateway, not on the publisher's origin — that is the
 * point. It is the same for every reader, it carries nothing about the device
 * that asks, and the bytes behind it were fetched once, by us, when we read the
 * manifest. `undefined` when the service declared no mark or the proxy refused
 * it, in which case the client draws its monogram, which §20.3 calls a complete
 * lockup rather than an error state.
 *
 * Pure: it reads the proxy's cache, it never fetches. A caller that has not
 * read the manifest yet gets `undefined`, which is correct — a mark for a
 * service nobody asked about has no business existing.
 */
export function manifestMarkUrl(
  baseUrl: string,
  manifest: Record<string, unknown> | null
): string | undefined {
  return cachedMarkResolution(baseUrl, manifest).url;
}

/**
 * A manifest's `provider` block — who publishes this data.
 *
 * NOT the LLM provider. `ExecuteOptions.provider`, `AgentResponse.provider` and
 * `/v1/llm`'s provider chain all mean "which model served this", and they are
 * unrelated to this value in every way that matters: one is an Astral
 * infrastructure choice, the other is the publishing organisation whose name the
 * client prints in its own chrome. Everything downstream of here calls it
 * `publisher` for that reason — a `ServiceResult.provider` sitting next to
 * `AgentResponse.provider` in the same JSON body is a mix-up waiting to happen,
 * and the one it would cause is "this panel says it came from Groq".
 *
 * The shape is forwarded, not flattened: a manifest that published a bare
 * hostname string gets a string, one that published `{ name, domain }` gets an
 * object. `providerIdentity()` in the renderer is the authority on whether a
 * value is a complete identity; this only refuses to forward empty noise, so the
 * client's judgement is never pre-empted by a gateway guess.
 *
 * `undefined` when the service publishes nothing usable, and deliberately no
 * placeholder: the client then renders "Unidentified source" and refuses the
 * surface. That refusal is the incentive working. A default here — the service
 * id, the hostname we happened to fetch from — would hand every anonymous
 * service the attribution it did not publish, and with it the right to paint.
 *
 * `logo_url` is dropped rather than forwarded, and stays dropped now that a
 * mark proxy exists. The proxy is not a general image fetcher that `logo_url`
 * could ride on; it is the enforcement of one narrow declaration, and three
 * things separate them:
 *
 *   - **`mark.path` names an origin; `logo_url` does not.** A path is resolved
 *     against the manifest's own `base_url` and pinned to it. `logo_url` is a
 *     free URL, so proxying it would mean the gateway fetching arbitrary remote
 *     origins on a publisher's say-so — a capability with the gateway's network
 *     position behind it, which is exactly what `url-guard` exists to refuse.
 *   - **`mark` has a floor and `logo_url` has none.** Shape, size, pixel edge,
 *     content type, one mark per service: all of it schema. There is nothing to
 *     validate a `logo_url` against, so anything forwarded through it would
 *     arrive at the client unmeasured.
 *   - **The client has one mark slot and `brand.mark` fills it.** A second
 *     source would be a second door into it, and the one that mattered would be
 *     the unvalidated one. §20.9 lists `logo_url` among the things deliberately
 *     outside the vocabulary; a gateway that quietly re-admitted it would be
 *     overruling the spec in the layer furthest from anyone reading it.
 *
 * Where a logo belongs in the chrome is also settled and it is nowhere: the
 * attribution header is text and stays text (§20.5).
 */
export function manifestPublisher(manifest: Record<string, unknown> | null): unknown {
  const provider = manifest?.provider;

  if (typeof provider === "string") {
    const trimmed = provider.trim();
    return trimmed ? trimmed.slice(0, 128) : undefined;
  }

  if (!provider || typeof provider !== "object" || Array.isArray(provider)) return undefined;

  const record = provider as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const domain = typeof record.domain === "string" ? record.domain.trim() : "";
  if (!name && !domain) return undefined;

  return {
    ...(name ? { name: name.slice(0, 128) } : {}),
    ...(domain ? { domain: domain.slice(0, 253) } : {}),
  };
}

/** The publisher for a service base URL, read from its cached manifest. */
export async function servicePublisher(
  baseUrl: string,
  opts: ManifestReadOptions = {}
): Promise<unknown> {
  return manifestPublisher(await serviceManifest(baseUrl, opts));
}

// ---------------------------------------------------------------------------
// §18 — the service's map of itself
// ---------------------------------------------------------------------------

/** A non-empty plain object, or undefined. The only shape test applied here. */
function usableBlock(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length > 0 ? record : undefined;
}

/**
 * The manifest's `navigation` block, forwarded verbatim.
 *
 * Deliberately unvalidated. `NavigationSchema` in the renderer is the authority
 * on whether a tree is a tree — it refuses cycles, unknown parents and orphan
 * nodes, all or nothing — and a gateway that pre-filtered would either duplicate
 * that judgement or, worse, disagree with it. The one thing checked is that
 * there is something here at all: an empty object must not travel, because the
 * client reads "declares no navigation" and "says nothing about navigation" as
 * two different facts and only one of them is true when a service published a
 * `{}`.
 *
 * `undefined` when the service published nothing, never `null` — an absent key
 * is the honest spelling of "not told", and a `null` is a value that a client
 * then has to special-case.
 */
export function manifestNavigation(manifest: Record<string, unknown> | null): unknown {
  return usableBlock(manifest?.navigation);
}

/**
 * The manifest's `i18n` overlay, forwarded verbatim.
 *
 * This is what lets the menu read in the user's language using the PUBLISHER's
 * own words — "Casos de uso", not a machine translation of "Use cases" and not
 * a slug turned into title case. Same rule as navigation: unvalidated,
 * non-empty, absent rather than null. `I18nOverlaySchema` on the client decides
 * what is usable.
 */
export function manifestI18n(manifest: Record<string, unknown> | null): unknown {
  return usableBlock(manifest?.i18n);
}

/**
 * The manifest's `ai_hints.rendering` block, forwarded verbatim.
 *
 * This is the block that carries `theme`, and without it a service has no
 * visual identity on this transport at all. Not a downgrade — an absence: with
 * no declared theme the panel draws no nav bar, no lockup and no surface, so
 * every service the browser path renders looks like every other one, and the
 * publisher's name in the attribution header is the only thing distinguishing
 * a bank from a social feed.
 *
 * ## Why `rendering` and not `ai_hints`
 *
 * `ai_hints` also carries `description` and `key_concepts`: prose the publisher
 * wrote FOR A MODEL, to be read as part of a prompt. Nothing downstream of this
 * point renders them — `FloatingPanel` reads `declaredHints.rendering.theme`
 * and the layout heuristics read the same subtree — so forwarding the rest
 * would put untrimmed, service-controlled text in the client's store and in the
 * inspector's "what the service declared" panel purely because it happened to
 * share a parent key. The narrowest thing that makes the feature work is the
 * thing that travels, and the wire name says exactly which block it is.
 *
 * The cost, stated rather than hidden: the Rust transport sends the whole
 * `ai_hints` and its panels therefore show `description` in the inspector where
 * a gateway-served panel will not. That is a difference in what the inspector
 * displays, not in what gets painted — and the direction of the difference is
 * "the browser path discloses less", which is the right way round to be wrong.
 *
 * Same rule as navigation and i18n: unvalidated, non-empty, absent rather than
 * null. `ThemeSchema` in the renderer is the authority on whether a theme is
 * usable, and it refuses the block whole on one bad value; a gateway that
 * pre-digested it here would either restate that judgement or silently disagree
 * with it, and the disagreement would be invisible from both ends.
 */
export function manifestRendering(manifest: Record<string, unknown> | null): unknown {
  const hints = manifest?.ai_hints;
  if (!hints || typeof hints !== "object" || Array.isArray(hints)) return undefined;
  return usableBlock((hints as Record<string, unknown>).rendering);
}

/**
 * `languages.content` — the languages this service's content EXISTS in.
 *
 * Two ways to get this wrong, pulling in opposite directions, and the rule here
 * is the only point that satisfies both.
 *
 * Not through `readLanguages`: that applies §19.11's assumption and hands back
 * `["en"]` for a service that declared nothing. Right where it lives —
 * negotiation must send something — and wrong here, because this value arrives
 * at the client as a DECLARATION and would put a "this page is only in English"
 * mark on every page of a service that never said so.
 *
 * But not a raw echo of the block either, which is the subtler one. The value
 * has to be what the client will ACT ON. `LanguagesSchema` is all-or-nothing:
 * a block missing `default`, naming a `default` that is not in `content`, or
 * repeating a tag is refused whole, and negotiation then falls back to the
 * assumption and asks for `en` and nothing else. Forwarding `content` off a
 * block we just refused would publish a promise the rest of the gateway has
 * already decided not to keep — the menu would mark a node available in Spanish
 * while every request for it goes out asking for English. So the same test
 * gates both: accepted by the schema, or absent.
 *
 * Absent, never `null` and never `[]` — "declares no content languages" is not
 * a thing a service can say, so the only honest spelling of "we were not told"
 * is a missing key.
 */
export function manifestContentLanguages(
  manifest: Record<string, unknown> | null
): string[] | undefined {
  // Read the way `readLanguages` reads it, and for the reason the paragraph
  // above gives: the same test has to gate both, so the forwarded list is the
  // one the gateway will actually negotiate with. `readBlock` (§23.1) is now
  // that test on both sides — a key or a word from a newer vocabulary costs
  // the key or the word, never the block.
  //
  // Nothing is logged here. `readLanguages` runs over the same bytes of the
  // same manifest and says it once; a second line would only teach whoever
  // reads the log that the gateway says everything twice.
  const parsed = readBlock(LanguagesSchema, manifest?.languages);
  return parsed.ok ? [...parsed.data.content] : undefined;
}

/**
 * Everything about a service's surface that travels on a result, from one read
 * of one manifest.
 *
 * The keys are the wire names, and they are not this module's to choose: the
 * client already reads `navigation`, `i18n` and `content_languages`, and the
 * Rust agent sends the same three. Two transports naming one fact differently
 * is how the client half of this feature sat finished and inert.
 */
export interface ServiceSurface {
  navigation?: unknown;
  i18n?: unknown;
  content_languages?: string[];
  /**
   * `ai_hints.rendering` — the block the service's theme lives in (§17, §20).
   *
   * The client reads it as `declaredHints.rendering`, which is where
   * `FloatingPanel` looks for `theme`. Absent when the service declared no
   * rendering hints, in which case the panel is drawn in Astral's own tokens:
   * a correct rendering of a service that asked for nothing, not a fallback.
   */
  rendering?: unknown;
  /**
   * Where the client may load this service's brand mark from (§20.3).
   *
   * A path on the GATEWAY — `/v1/mark/<key>` — and never the publisher's own
   * URL. That distinction is the whole feature: `logo_url` was dropped because
   * a service-controlled image URL fetched at render time reports the reader to
   * the publisher every time a panel paints. This one points at bytes we
   * already hold, it is identical for every reader, and loading it tells the
   * publisher nothing because the publisher is not involved.
   *
   * Absent when the service declared no mark or the proxy refused it — today
   * that includes every SVG, which is every mark the reference service
   * publishes. The client then draws the monogram.
   */
  mark_url?: string;
}

/**
 * Build the surface from an already-read manifest, omitting what is absent.
 *
 * `baseUrl` is only used to find the mark the proxy stored for this service. It
 * is optional so the existing callers and tests that have no base URL keep
 * working and simply get no mark.
 */
export function manifestSurface(
  manifest: Record<string, unknown> | null,
  baseUrl?: string
): ServiceSurface {
  const navigation = manifestNavigation(manifest);
  const i18n = manifestI18n(manifest);
  const contentLanguages = manifestContentLanguages(manifest);
  const rendering = manifestRendering(manifest);
  const markUrl = baseUrl ? manifestMarkUrl(baseUrl, manifest) : undefined;
  return {
    ...(navigation !== undefined ? { navigation } : {}),
    ...(i18n !== undefined ? { i18n } : {}),
    ...(contentLanguages !== undefined ? { content_languages: contentLanguages } : {}),
    ...(rendering !== undefined ? { rendering } : {}),
    ...(markUrl !== undefined ? { mark_url: markUrl } : {}),
  };
}
