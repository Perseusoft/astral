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

/**
 * The parsed manifest for a service base URL, or `null` when it cannot be read.
 *
 * `baseUrl` is the service root; the manifest is at `/.well-known/uadp.json`
 * beneath it (UADP autodiscovery).
 */
export async function serviceManifest(baseUrl: string): Promise<Record<string, unknown> | null> {
  const root = baseUrl.replace(/\/$/, "");
  const cached = cache.get(root);
  if (cached && cached.expires > Date.now()) return cached.manifest;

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
  }

  cache.set(root, { manifest, expires: Date.now() + (manifest ? TTL_MS : FAILURE_TTL_MS) });
  return manifest;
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
 * `logo_url` is dropped rather than forwarded. The client never renders it (a
 * service-controlled URL fetched on every panel is the same beacon the font
 * policy exists to prevent), so passing it on would only put a live URL from
 * untrusted data into a response body that has no use for it.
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
export async function servicePublisher(baseUrl: string): Promise<unknown> {
  return manifestPublisher(await serviceManifest(baseUrl));
}
