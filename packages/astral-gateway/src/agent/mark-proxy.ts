/**
 * The mark proxy — how a publisher's logo reaches a reader without reaching
 * the publisher back (§20.3).
 *
 * `theme.brand.mark.path` is a path on the service's own origin, and the client
 * is forbidden from resolving it. The reason is not squeamishness about image
 * tags: a per-render URL that the publisher controls reports that THIS device,
 * at THIS moment, rendered content only that publisher serves — on every paint,
 * with response timing and cache behaviour thrown in. It is the same objection
 * that keeps remote fonts out of the renderer and that made the gateway drop
 * `provider.logo_url`, and it does not weaken because the asset is prettier.
 *
 * The spec's answer is that the mark is fetched by whoever fetched the
 * MANIFEST, at that moment, so the request discloses nothing the manifest fetch
 * had not already disclosed. In Astral that party is this gateway. Hence:
 *
 *   - it is called from `serviceManifest()` and only from there, on the same
 *     cache miss that went out for the manifest — never from a render, a panel
 *     opening, or a user action;
 *   - the result is cached for a day, keyed by service and `hints_version`, so
 *     a publisher sees at most one mark fetch per version per day, from an
 *     origin that is not the reader's;
 *   - the bytes are served back from the gateway's own origin under an opaque
 *     key, the same key for every reader, so the publisher never sees any of
 *     them and the client never has a publisher URL to fetch.
 *
 * ## What this build does NOT do, and what it costs
 *
 * §20.3 requires the proxy to DECODE AND RE-ENCODE every accepted image as a
 * static raster and serve only what it encoded, so that service bytes never
 * reach a client verbatim. That needs an image codec, and adding one is out of
 * scope for this pass. The consequences are stated rather than hidden:
 *
 *   - **SVG is refused**, always, with `svg_needs_raster`. Delivered as SVG a
 *     logo is a script vector, a fetch vector and — through SMIL and CSS
 *     keyframes, both of which run inside an `<img>`-loaded SVG — an unbounded
 *     animation loop that would walk straight past every cap §20.4 spends its
 *     length establishing. Rasterising is the fix; sanitising is an allowlist
 *     that has to stay right forever. Until the codec lands the mark is refused
 *     and the client draws its monogram, which is a complete lockup.
 *     **The landing's own mark is `/logo-icon.svg`, so Astral's logo will keep
 *     rendering as the letter A until rasterisation lands.**
 *   - **PNG and WebP are validated and forwarded verbatim.** Every cap that can
 *     be enforced without decoding is: byte size, declared type versus sniffed
 *     type, pixel dimensions read from the header, and a refusal of animated
 *     PNG and animated WebP (which the spec would flatten and this build cannot,
 *     so it declines them instead of serving a moving logo). What is not
 *     enforced is the re-encode, so a malformed raster reaches the client's
 *     decoder as the publisher wrote it. The client renders it in an `<img>`,
 *     never inline, never in a frame, which is the containment that makes the
 *     gap tolerable — not one that makes it absent.
 */

import { THEME_FLOOR } from "@astral/uadp-core";
import { BlockedUrlError, readCappedBytes, safeFetch } from "./url-guard.js";
import { createHash } from "node:crypto";

/** Longest a mark fetch may take before the mark is simply absent. */
const FETCH_TIMEOUT_MS = 4000;

/** How long a refusal is remembered, so a broken mark is not re-fetched hourly. */
const REFUSAL_TTL_MS = 10 * 60_000;

/** A fixed user agent: nothing about the reader, ever. */
const USER_AGENT = "AstralMarkProxy/1.0 (+https://astral.perseusoft.tech)";

/** Output types. SVG is input-only, and only once a rasteriser exists. */
const RASTER_TYPES = new Set(["image/png", "image/webp"]);

/**
 * Why a mark is not being served.
 *
 * Carried into the log and into `/v1/mark`'s own diagnostics rather than
 * swallowed: §20.3 says a refusal is recorded with its reason, and a publisher
 * whose logo silently never appears has been told nothing.
 */
export type MarkRefusal =
  | "not_declared"
  | "invalid_path"
  | "blocked_url"
  | "fetch_failed"
  | "bad_status"
  | "too_large"
  | "unsupported_type"
  | "type_mismatch"
  | "svg_needs_raster"
  | "animated"
  | "too_many_pixels"
  | "undecodable";

export interface StoredMark {
  key: string;
  bytes: Uint8Array;
  contentType: string;
  /** ms epoch. Marks are re-read when the manifest is, never on a client's ask. */
  expires: number;
}

export interface MarkResolution {
  /** The gateway-relative path a client may load the mark from, when there is one. */
  url?: string;
  refusedBecause?: MarkRefusal;
  /** Free-text detail for the log. Never sent to a client. */
  detail?: string;
}

/** Key → bytes. The only thing `/v1/mark` is allowed to serve. */
const store = new Map<string, StoredMark>();
/** Cache key → what happened, so a refusal is not re-attempted per manifest read. */
const outcomes = new Map<string, { resolution: MarkResolution; expires: number }>();

export function clearMarkCache(): void {
  store.clear();
  outcomes.clear();
}

// ---------------------------------------------------------------------------
// Reading the declaration
// ---------------------------------------------------------------------------

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The declared mark path and the version it belongs to.
 *
 * Deliberately NOT validated with `MarkSchema` here. The schema is strict about
 * the whole `brand` block and refuses it whole on one unknown key — which is
 * right for the renderer, whose job is to decide whether a THEME is usable. The
 * proxy's job is narrower: it fetches one path, and the only thing that matters
 * is whether that one string is a same-origin path to an image. So the path is
 * re-checked against the same rule the schema states (absolute, no scheme, no
 * host, no query, no fragment, no climb, one of three extensions) and nothing
 * else about the theme can stop a logo from being fetched.
 */
const PATH_RE = /^\/(?!\/)[^\s?#\\]*\.(svg|png|webp)$/i;

export interface DeclaredMark {
  path: string;
  hintsVersion: string;
}

export function declaredMark(manifest: Record<string, unknown> | null): DeclaredMark | null {
  const theme = record(record(record(manifest?.ai_hints)?.rendering)?.theme);
  const path = record(record(theme?.brand)?.mark)?.path;
  if (typeof path !== "string" || path.length < 6 || path.length > 512) return null;
  if (!PATH_RE.test(path) || path.split("/").includes("..")) return null;
  // The version the mark belongs to, so a publisher who ships a new logo under
  // a new `hints_version` is not waiting a day for it. Anything unusable
  // collapses to a constant, which just means the day-long cache is the only
  // thing that expires it.
  const versioning = record(manifest?.versioning);
  const declared = versioning?.hints_version ?? record(manifest?.ai_hints)?.hints_version;
  return {
    path,
    hintsVersion: typeof declared === "string" ? declared.slice(0, 64) : "0",
  };
}

/** Stable, opaque, and the same for every reader: service + version + path. */
export function markKey(baseUrl: string, mark: DeclaredMark): string {
  return createHash("sha256")
    .update(`${baseUrl}\u0000${mark.hintsVersion}\u0000${mark.path}`)
    .digest("hex")
    .slice(0, 32);
}

// ---------------------------------------------------------------------------
// Reading an image without decoding it
// ---------------------------------------------------------------------------

export interface ImageFacts {
  type: "image/png" | "image/webp" | "image/svg+xml";
  width?: number;
  height?: number;
  animated?: boolean;
}

const ascii = (b: Uint8Array, at: number, len: number): string =>
  String.fromCharCode(...b.subarray(at, at + len));

/**
 * What these bytes actually are, from their own header.
 *
 * The `Content-Type` a service sends is a claim, not a fact, and the one attack
 * it enables is precisely the one this module exists to prevent: declare
 * `image/png`, send an SVG, and an `<img>` will happily run its animation and
 * its `<image href>` fetches. So the bytes are sniffed and the two must agree.
 *
 * Nothing here decodes pixels. PNG dimensions are the IHDR chunk, which is
 * required to be first; WebP's are in whichever of VP8/VP8L/VP8X opens the
 * RIFF; animation is the presence of `acTL` (APNG) or the ANIM flag (WebP).
 */
export function sniffImage(bytes: Uint8Array): ImageFacts | null {
  if (bytes.length < 16) return null;

  // --- PNG ---------------------------------------------------------------
  const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (PNG_SIG.every((b, i) => bytes[i] === b)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (ascii(bytes, 12, 4) !== "IHDR") return null;
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    // `acTL` before the first `IDAT` is what makes a PNG animated. Walking the
    // chunk list is cheap and exact; searching the whole buffer for the four
    // bytes would false-positive on compressed image data.
    let animated = false;
    let at = 8;
    while (at + 8 <= bytes.length) {
      const len = view.getUint32(at);
      const type = ascii(bytes, at + 4, 4);
      if (type === "acTL") {
        animated = true;
        break;
      }
      if (type === "IDAT" || type === "IEND") break;
      if (len > bytes.length) break;
      at += 12 + len;
    }
    return { type: "image/png", width, height, animated };
  }

  // --- WebP --------------------------------------------------------------
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    const chunk = ascii(bytes, 12, 4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (chunk === "VP8X" && bytes.length >= 30) {
      const flags = bytes[20];
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { type: "image/webp", width, height, animated: (flags & 0x02) !== 0 };
    }
    if (chunk === "VP8 " && bytes.length >= 30) {
      // Key frame: 3-byte frame tag, the 3-byte start code, then 14-bit sizes.
      if (!(bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a)) return null;
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return { type: "image/webp", width, height, animated: false };
    }
    if (chunk === "VP8L" && bytes.length >= 25) {
      if (bytes[20] !== 0x2f) return null;
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { type: "image/webp", width, height, animated: false };
    }
    return null;
  }

  // --- SVG ---------------------------------------------------------------
  // Text, so the leading bytes may be a BOM, a declaration, a doctype or a
  // comment. Anything whose first kilobyte contains `<svg` is treated as one:
  // the point is to RECOGNISE it so it can be refused, and a loose test refuses
  // more, not less.
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 1024));
  if (/<svg[\s>]/i.test(head)) return { type: "image/svg+xml" };

  return null;
}

// ---------------------------------------------------------------------------
// The fetch
// ---------------------------------------------------------------------------

function refuse(reason: MarkRefusal, detail?: string): MarkResolution {
  return { refusedBecause: reason, ...(detail ? { detail } : {}) };
}

/**
 * Fetch, check and store a service's mark. Call this only alongside a manifest
 * read.
 *
 * Returns what a client may be told: a gateway-relative URL, or a refusal with
 * its reason. Never throws — a logo is decoration, and nothing about a panel
 * should fail because a publisher's PNG is 4 MB.
 */
export async function resolveServiceMark(
  baseUrl: string,
  manifest: Record<string, unknown> | null
): Promise<MarkResolution> {
  const mark = declaredMark(manifest);
  if (!mark) return refuse("not_declared");

  const root = baseUrl.replace(/\/$/, "");
  const key = markKey(root, mark);

  const cached = outcomes.get(key);
  if (cached && cached.expires > Date.now()) return cached.resolution;

  const resolution = await fetchMark(root, mark, key);
  const ttl = resolution.url ? THEME_FLOOR.mark_cache_s_min * 1000 : REFUSAL_TTL_MS;
  outcomes.set(key, { resolution, expires: Date.now() + ttl });
  if (resolution.refusedBecause) {
    console.warn(
      `[mark] ${root}${mark.path} refused: ${resolution.refusedBecause}` +
        (resolution.detail ? ` (${resolution.detail})` : "")
    );
  }
  return resolution;
}

async function fetchMark(root: string, mark: DeclaredMark, key: string): Promise<MarkResolution> {
  let origin: string;
  let target: string;
  try {
    const base = new URL(root);
    if (base.protocol !== "https:" && base.hostname !== "localhost") {
      // §20.3: resolved against the manifest's base_url, over https. A plain
      // http origin would put the bytes — and the fact of the fetch — on the
      // wire for anyone between the gateway and the publisher.
      return refuse("blocked_url", `not https: ${base.protocol}`);
    }
    origin = base.origin;
    target = new URL(mark.path, base).toString();
  } catch {
    return refuse("invalid_path", root);
  }

  let res: Response;
  try {
    res = await safeFetch(
      target,
      {
        // No cookies, no credentials, no user-derived header, a fixed agent.
        headers: { Accept: "image/png,image/webp,image/svg+xml", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
      2,
      { pinOrigin: origin }
    );
  } catch (e) {
    if (e instanceof BlockedUrlError) return refuse("blocked_url", e.message);
    return refuse("fetch_failed", (e as Error)?.message);
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return refuse("bad_status", `HTTP ${res.status}`);
  }

  const declaredType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!(THEME_FLOOR.mark_content_types as readonly string[]).includes(declaredType)) {
    await res.body?.cancel().catch(() => {});
    return refuse("unsupported_type", declaredType || "(none)");
  }

  let bytes: Uint8Array;
  try {
    bytes = await readCappedBytes(res, THEME_FLOOR.mark_bytes_max);
  } catch (e) {
    return refuse("too_large", (e as Error)?.message);
  }

  const checked = checkMarkBytes(declaredType, bytes);
  if (!checked.ok) return refuse(checked.reason, checked.detail);

  sweep();
  store.set(key, {
    key,
    bytes,
    contentType: checked.type,
    expires: Date.now() + THEME_FLOOR.mark_cache_s_min * 1000,
  });
  return { url: `/v1/mark/${key}` };
}

/**
 * Everything the floor says about a mark that can be decided from its bytes.
 *
 * Split out from the fetch so it can be tested without a network, because this
 * is where the interesting refusals live and a refusal that is never exercised
 * is a refusal nobody can trust.
 */
export type MarkCheck =
  | { ok: true; type: "image/png" | "image/webp" }
  | { ok: false; reason: MarkRefusal; detail?: string };

export function checkMarkBytes(declaredType: string, bytes: Uint8Array): MarkCheck {
  const facts = sniffImage(bytes);
  if (!facts) return { ok: false, reason: "undecodable", detail: `${bytes.length} bytes` };
  if (facts.type !== declaredType) {
    // The claim and the bytes disagree. That is the whole SVG-as-PNG attack —
    // an `<img>` will run an SVG's animation and its `<image href>` fetches no
    // matter what header came with it — and there is no benign reading of it.
    return {
      ok: false,
      reason: "type_mismatch",
      detail: `declared ${declaredType}, sniffed ${facts.type}`,
    };
  }
  if (!RASTER_TYPES.has(facts.type)) return { ok: false, reason: "svg_needs_raster" };
  if (facts.animated) return { ok: false, reason: "animated", detail: facts.type };
  const edge = Math.max(facts.width ?? 0, facts.height ?? 0);
  if (edge === 0) return { ok: false, reason: "undecodable", detail: "no dimensions" };
  if (edge > THEME_FLOOR.mark_source_px_max) {
    // Refused, not downscaled: a service that ships a 4000px logo has been told
    // where the floor is.
    return { ok: false, reason: "too_many_pixels", detail: `${facts.width}x${facts.height}` };
  }
  return { ok: true, type: facts.type as "image/png" | "image/webp" };
}

/**
 * What the proxy decided about this service's mark last time it looked.
 *
 * Pure: a cache read with no fetch behind it, so a caller on the render path
 * cannot accidentally become the party that reaches out to the publisher. An
 * unresolved mark reads as "not declared" here, which is the same thing the
 * client does with it — draw the monogram.
 */
export function cachedMarkResolution(
  baseUrl: string,
  manifest: Record<string, unknown> | null
): MarkResolution {
  const mark = declaredMark(manifest);
  if (!mark) return refuse("not_declared");
  const hit = outcomes.get(markKey(baseUrl.replace(/\/$/, ""), mark));
  if (!hit || hit.expires <= Date.now()) return refuse("not_declared");
  return hit.resolution;
}

/**
 * Drop what has expired, and — if a great many services have been seen since
 * the process started — the oldest survivor.
 *
 * 64 KiB each and one per service per version is not a memory problem at any
 * plausible scale, but an unbounded map that only ever grows is one eventually,
 * and a gateway is a long-lived process.
 */
const STORE_MAX = 256;

function sweep(): void {
  const now = Date.now();
  for (const [k, v] of store) if (v.expires <= now) store.delete(k);
  while (store.size >= STORE_MAX) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    store.delete(oldest.value);
  }
}

/**
 * The bytes for a key, or null.
 *
 * Deliberately a pure lookup with no fetch anywhere behind it. A route that
 * could fetch on a client's ask would be an open image proxy with the
 * gateway's network position, which is the thing `url-guard` exists to prevent
 * — and it would also undo the privacy property, by turning one fetch per
 * version per day back into one per reader.
 */
export function storedMark(key: string): StoredMark | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    store.delete(key);
    return null;
  }
  return hit;
}
