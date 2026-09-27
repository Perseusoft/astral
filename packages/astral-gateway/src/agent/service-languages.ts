/**
 * What a service says about its own languages — read once, cached, degraded
 * loudly.
 *
 * Negotiation needs the manifest BEFORE the content request goes out, for two
 * reasons: `languages.content` is what makes the `Accept-Language` header cover
 * declared variants (`es` → `es, es-ES;q=0.9`), and it is the only thing that
 * can say "this service has no Spanish at all" rather than "this endpoint
 * answered in English". So this is a pre-flight fetch, and it is cached hard: a
 * manifest is a contract with a version, not a feed.
 *
 * Failure is never fatal. An unreachable manifest, a 404, a body that is not
 * JSON, or a `languages` block that fails `LanguagesSchema` all land on the
 * §19.11 assumption — `default = ai_hints.language ?? "en"`, `content =
 * [default]` — which puts the service in the "does not have your language"
 * branch. That is the conservative direction: the user gets a mark and an offer
 * to translate, never a silent claim that they got what they asked for.
 */

import { LanguagesSchema, type Languages } from "@astral/uadp-core";
import { assumedLanguages } from "./content-language.js";

export interface ServiceLanguageInfo {
  languages: Languages;
  /** false when the block was missing or invalid and §19.11's assumption was used. */
  declared: boolean;
  /** `elevated` gates remote translation (§19.8, privacy before cost). */
  elevated: boolean;
}

interface CacheEntry {
  value: ServiceLanguageInfo;
  expires: number;
}

/**
 * Ten minutes. Long because a manifest is versioned and changes rarely; not
 * forever because a service adding Spanish should not need a gateway restart to
 * be noticed. Failures are cached too, for a tenth of the time — a service that
 * is down must not be re-probed on every tool call, and must not be written off
 * for ten minutes either.
 */
const TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 3000;
/** A manifest is a page of JSON. Anything larger is not one. */
const MAX_MANIFEST_BYTES = 512 * 1024;

const cache = new Map<string, CacheEntry>();

export function clearServiceLanguageCache(): void {
  cache.clear();
}

/**
 * `languages` + `security_tier` for a service base URL.
 *
 * `baseUrl` is the service root; the manifest is at
 * `/.well-known/uadp.json` beneath it (UADP autodiscovery).
 */
export async function serviceLanguageInfo(baseUrl: string): Promise<ServiceLanguageInfo> {
  const root = baseUrl.replace(/\/$/, "");
  const cached = cache.get(root);
  if (cached && cached.expires > Date.now()) return cached.value;

  let value: ServiceLanguageInfo;
  let ok = false;
  try {
    const res = await fetch(`${root}/.well-known/uadp.json`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_MANIFEST_BYTES) throw new Error("manifest too large");
    const manifest = JSON.parse(new TextDecoder().decode(buf)) as Record<string, unknown>;
    value = readLanguages(manifest);
    ok = true;
  } catch (e) {
    value = { languages: assumedLanguages(), declared: false, elevated: false };
    console.warn(`[content-language] no manifest languages for ${root}: ${(e as Error)?.message}`);
  }

  cache.set(root, { value, expires: Date.now() + (ok ? TTL_MS : FAILURE_TTL_MS) });
  return value;
}

/**
 * Pull `languages` out of a parsed manifest.
 *
 * Exported so the tests can run the real
 * `apps/landing/public/.well-known/uadp.json` through it without a server.
 */
export function readLanguages(manifest: Record<string, unknown>): ServiceLanguageInfo {
  const elevated = manifest.security_tier === "elevated";
  const parsed = LanguagesSchema.safeParse(manifest.languages);
  if (parsed.success) return { languages: parsed.data, declared: true, elevated };

  if (manifest.languages !== undefined) {
    console.warn(
      `[content-language] ignoring an invalid languages block: ${parsed.error.issues
        .map((i) => `${i.path.join(".")} ${i.message}`)
        .join("; ")}`
    );
  }
  // §19.11: a v3.1 manifest's `ai_hints.language` is the one hint left.
  const hinted = (manifest.ai_hints as { language?: unknown } | undefined)?.language;
  return {
    languages: assumedLanguages(typeof hinted === "string" ? hinted : "en"),
    declared: false,
    elevated,
  };
}
