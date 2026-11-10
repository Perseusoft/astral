/**
 * The one gate every server-side fetch of a CALLER-SUPPLIED URL goes through.
 *
 * The gateway runs on a host that can reach things the caller cannot: the
 * loopback interface, the private network around it, and — on every major
 * cloud — a link-local metadata endpoint that hands out credentials to anyone
 * who asks. A route that takes a URL and fetches it is therefore not a read,
 * it is a capability, and without a destination policy that capability is
 * handed to whoever finds the URL.
 *
 * This is a port of the shape already proven in
 * `apps/desktop/src-tauri/src/commands/fetch_url.rs`, deliberately not a second
 * invention of it: scheme allowlist, literal-address ranges refused (including
 * the IPv4-mapped IPv6 spellings), local names refused, and — the part that is
 * usually the bug's second life — the SAME check applied to every redirect hop
 * rather than only to the URL the caller typed. `redirect: "follow"` performs
 * the hops inside the runtime where no policy can see them, so `safeFetch`
 * follows them itself.
 *
 * Two things this adds beyond the Rust version, both because the gateway is
 * reachable by strangers and the desktop command is not:
 *
 *   - **Name resolution is checked.** `http://metadata.attacker.example/` is a
 *     perfectly ordinary hostname whose A record is `169.254.169.254`; a
 *     URL-only filter waves it through. Every address a host resolves to must
 *     be public, and a lookup that fails refuses rather than proceeds.
 *   - **Failure is closed.** Every rejection path throws `BlockedUrlError`,
 *     never returns a falsy "couldn't tell".
 *
 * ## The limit, stated plainly
 *
 * This narrows DNS rebinding; it does not close it. The address is validated
 * at resolution time and the request is then made BY NAME, so a record with a
 * one-second TTL can answer `93.184.216.34` to our check and `127.0.0.1` to the
 * fetch that follows. Closing that needs the connection pinned to the address
 * we validated — a custom connector/dispatcher the runtime's `fetch` does not
 * expose. What is closed: literal private addresses in every spelling, local
 * and cloud-internal names, non-http(s) schemes, a redirect into any of those,
 * and a hostname whose *stable* records point inside.
 */

import { lookup } from "node:dns/promises";

/** Hops allowed before a chain is treated as a loop. Matches the Rust command. */
export const MAX_REDIRECTS = 5;

/** How long name resolution may take before the destination is refused. */
const DNS_TIMEOUT_MS = 2000;

/**
 * A destination the gateway refuses to reach.
 *
 * Its own class so callers can tell "we would not go there" apart from "we went
 * and it failed" — the readability route turns the first into a refusal and
 * must not retry it through the browser.
 */
export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedUrlError";
  }
}

// ---------------------------------------------------------------------------
// Address ranges
// ---------------------------------------------------------------------------

/** A strict dotted quad. The URL parser has already normalised `0177.0.0.1`. */
function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    nums.push(n);
  }
  return nums as [number, number, number, number];
}

/** True when this IPv4 address is routable on the public internet. */
export function isPublicIpv4(octets: readonly number[]): boolean {
  const [a, b, c, d] = octets;
  const reserved =
    // 0.0.0.0/8 "this network", which includes the unspecified address
    a === 0 ||
    // 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 private
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // 127.0.0.0/8 loopback
    a === 127 ||
    // 169.254.0.0/16 link-local — where every cloud metadata endpoint lives
    (a === 169 && b === 254) ||
    // 100.64.0.0/10 carrier-grade NAT
    (a === 100 && (b & 0xc0) === 64) ||
    // 192.0.0.0/24 IETF protocol assignments
    (a === 192 && b === 0 && c === 0) ||
    // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 documentation
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    // 198.18.0.0/15 benchmarking
    (a === 198 && (b & 0xfe) === 18) ||
    // 224.0.0.0/4 multicast, 240.0.0.0/4 reserved, 255.255.255.255 broadcast
    a >= 224 ||
    (a === 255 && b === 255 && c === 255 && d === 255);
  return !reserved;
}

/** Expand an IPv6 literal (already normalised by the URL parser) to 8 groups. */
function parseIpv6(host: string): number[] | null {
  let text = host;
  // A trailing dotted quad (`::ffff:127.0.0.1`) is legal and is what makes
  // loopback reachable through an address that looks like v6.
  const tail = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (tail) {
    const v4 = parseIpv4(tail[1]);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, tail.index)}${hi}:${lo}`;
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tailGroups = halves.length === 2 ? (halves[1] ? halves[1].split(":") : []) : [];
  const fill = halves.length === 2 ? 8 - head.length - tailGroups.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array.from({ length: fill }, () => "0"), ...tailGroups];
  if (groups.length !== 8) return null;

  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

/** True when this IPv6 address is routable on the public internet. */
export function isPublicIpv6(groups: readonly number[]): boolean {
  // :: unspecified and ::1 loopback
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] <= 1) return false;

  // ::ffff:a.b.c.d mapped and ::a.b.c.d compatible — judged by the address they
  // embed, or `::ffff:127.0.0.1` would be "some v6 address we don't know".
  if (groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0xffff || groups[5] === 0)) {
    return isPublicIpv4([groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]);
  }
  // 64:ff9b::/96 and 64:ff9b:1::/48 NAT64. Not in the Rust version because a
  // desktop has no NAT64 gateway to speak of; a cloud host can, and
  // `64:ff9b::a9fe:a9fe` is then another spelling of the metadata endpoint.
  if (groups[0] === 0x64 && groups[1] === 0xff9b) {
    const v4 = [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
    return isPublicIpv4(v4);
  }
  const head = groups[0];
  // ff00::/8 multicast, fc00::/7 unique-local, fe80::/10 link-local
  if ((head & 0xff00) === 0xff00) return false;
  if ((head & 0xfe00) === 0xfc00) return false;
  if ((head & 0xffc0) === 0xfe80) return false;
  return true;
}

/**
 * True when a literal address string is public.
 *
 * Returns false for anything it cannot parse: an address we cannot classify is
 * not one we are willing to fetch.
 */
export function isPublicIp(address: string): boolean {
  const bare = address.replace(/^\[/, "").replace(/\]$/, "");
  const v4 = parseIpv4(bare);
  if (v4) return isPublicIpv4(v4);
  const v6 = parseIpv6(bare);
  if (v6) return isPublicIpv6(v6);
  return false;
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/**
 * Names that never leave the machine or the cloud fabric around it.
 *
 * `.internal` is on the list because it is what GCP calls its metadata host
 * (`metadata.google.internal`) and what several providers use for in-VPC names.
 * Resolution would usually catch those too; this catches them one step earlier
 * and without a lookup.
 */
function isLocalName(host: string): boolean {
  const h = host.replace(/\.$/, "");
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".localdomain")
  );
}

/**
 * The parts of the policy that need no network: scheme, host shape, literal
 * ranges, local names.
 *
 * Separate from the full check because the browser path applies it to every
 * sub-resource a page loads, where a DNS round-trip per image is not something
 * a 15-second page load can afford.
 */
export function assertUrlShape(raw: string | URL): URL {
  let url: URL;
  try {
    url = raw instanceof URL ? raw : new URL(raw);
  } catch {
    throw new BlockedUrlError("Not a URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError(`Refusing scheme: ${url.protocol.replace(":", "")}`);
  }

  const host = url.hostname.toLowerCase();
  if (!host) throw new BlockedUrlError("URL has no host");
  if (isLocalName(host)) throw new BlockedUrlError(`Refusing local address: ${host}`);

  const bare = host.replace(/^\[/, "").replace(/\]$/, "");
  const looksLikeIp = /^[\d.]+$/.test(bare) || bare.includes(":");
  if (looksLikeIp && !isPublicIp(bare)) {
    throw new BlockedUrlError(`Refusing private address: ${host}`);
  }

  // A single-label name (`intranet`, `db`, `redis`) is resolved through the
  // host's search domains, i.e. it names something on the internal network.
  // No public site is reached that way, so refuse it before any lookup.
  if (!looksLikeIp && !bare.replace(/\.$/, "").includes(".")) {
    throw new BlockedUrlError(`Refusing single-label host: ${host}`);
  }

  return url;
}

/** Resolve a hostname, refusing rather than waiting forever. */
async function resolveAll(host: string): Promise<string[]> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new BlockedUrlError(`Name resolution timed out: ${host}`)), DNS_TIMEOUT_MS)
  );
  try {
    const records = await Promise.race([lookup(host, { all: true, verbatim: true }), timeout]);
    return records.map((r) => r.address);
  } catch (e) {
    if (e instanceof BlockedUrlError) throw e;
    throw new BlockedUrlError(`Cannot resolve host: ${host}`);
  }
}

/**
 * Every address a name resolves to must be public — ALL of them, not the first.
 *
 * A host with several records is only as safe as its worst one: a resolver that
 * round-robins `93.184.216.34` and `127.0.0.1` would pass a check that stopped
 * at the first answer and fail the user on the second request. Zero records is
 * a refusal too: "we could not tell" must never read as "go ahead".
 *
 * Split out from the lookup so the rule can be tested without a resolver.
 */
export function assertAddressesPublic(host: string, addresses: readonly string[]): void {
  if (addresses.length === 0) throw new BlockedUrlError(`Host resolves to nothing: ${host}`);
  for (const address of addresses) {
    if (!isPublicIp(address)) {
      throw new BlockedUrlError(`Refusing host that resolves to a private address: ${host}`);
    }
  }
}

/**
 * The full policy: shape, then every address the host resolves to.
 *
 * Throws `BlockedUrlError` on refusal.
 */
export async function assertPublicHttpUrl(raw: string | URL): Promise<URL> {
  const url = assertUrlShape(raw);
  const host = url.hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");

  // A literal address was already classified by shape; resolving it again would
  // only be the OS handing the same string back.
  if (/^[\d.]+$/.test(host) || host.includes(":")) return url;

  assertAddressesPublic(host, await resolveAll(host));
  return url;
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * `fetch`, with the destination policy applied to the first URL and to every
 * hop after it.
 *
 * Redirects are followed here, one at a time, because `redirect: "follow"`
 * performs them inside the runtime: the guard would see the URL the caller
 * supplied and never the one actually fetched, which is exactly how a filter
 * like this survives its own fix. A public host answering
 * `302 Location: http://169.254.169.254/` is the whole attack, and it costs one
 * header to write.
 */
export interface SafeFetchOptions {
  /**
   * Refuse any hop that leaves this origin.
   *
   * For the callers whose whole premise is "this resource belongs to that
   * service": a brand mark is declared as a path on the publisher's own origin
   * (§20.3), so a `302` pointing anywhere else is not a redirect to follow, it
   * is a different publisher's bytes arriving under this one's name. The
   * address policy above still applies to every hop; this narrows it further
   * for callers that can say where they expect to land.
   */
  pinOrigin?: string;
}

export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  maxRedirects = MAX_REDIRECTS,
  opts: SafeFetchOptions = {}
): Promise<Response> {
  let current = await assertPublicHttpUrl(rawUrl);
  if (opts.pinOrigin && current.origin !== opts.pinOrigin) {
    throw new BlockedUrlError(`Refusing cross-origin URL: ${current.origin}`);
  }

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (!REDIRECT_STATUSES.has(res.status)) return res;

    const location = res.headers.get("location");
    if (!location) return res;
    // Cancel the redirect body; nothing reads it and leaving it open holds a
    // socket for the life of the chain.
    await res.body?.cancel().catch(() => {});

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      throw new BlockedUrlError("Redirect to an unparseable location");
    }
    current = await assertPublicHttpUrl(next);
    if (opts.pinOrigin && current.origin !== opts.pinOrigin) {
      throw new BlockedUrlError(`Refusing redirect to another origin: ${current.origin}`);
    }
  }

  throw new BlockedUrlError(`Too many redirects (> ${maxRedirects})`);
}

/**
 * Read a response body with a running cap, dropping the connection the moment
 * it is passed.
 *
 * `arrayBuffer()` buffers whatever arrives before anyone can object, so a body
 * that lies about its length — or sends no length at all — is a memory bill the
 * caller never agreed to.
 */
export async function readCapped(res: Response, maxBytes: number): Promise<string> {
  return new TextDecoder().decode(await readCappedBytes(res, maxBytes));
}

/**
 * The same running cap, for a body that is not text.
 *
 * An image is bytes, and decoding one as UTF-8 to measure it would both corrupt
 * it and multiply its size. Same contract as `readCapped`: the declared length
 * is refused up front when it is already over, the stream is cut the moment the
 * running total passes, and the connection is dropped rather than drained.
 */
export async function readCappedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = parseInt(res.headers.get("content-length") ?? "0", 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`Too large: ${declared} bytes`);
  }

  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`Too large: over ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
    if (total > maxBytes) await res.body?.cancel().catch(() => {});
  }

  const joined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    joined.set(c, offset);
    offset += c.byteLength;
  }
  return joined;
}
