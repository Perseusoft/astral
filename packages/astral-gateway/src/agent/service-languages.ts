/**
 * What a service says about its own languages — read once, cached, degraded
 * loudly.
 *
 * Negotiation needs the manifest BEFORE the content request goes out, for two
 * reasons: `languages.content` is what makes the `Accept-Language` header cover
 * declared variants (`es` → `es, es-ES;q=0.9`), and it is the only thing that
 * can say "this service has no Spanish at all" rather than "this endpoint
 * answered in English". So this is a pre-flight fetch, and it is cached hard: a
 * manifest is a contract with a version, not a feed. The fetch and the cache now
 * live in `service-manifest.ts`, because attribution needs the same document and
 * two reads of one manifest is one read too many.
 *
 * Failure is never fatal. An unreachable manifest, a 404, a body that is not
 * JSON, or a `languages` block that fails `LanguagesSchema` all land on the
 * §19.11 assumption — `default = ai_hints.language ?? "en"`, `content =
 * [default]` — which puts the service in the "does not have your language"
 * branch. That is the conservative direction: the user gets a mark and an offer
 * to translate, never a silent claim that they got what they asked for.
 */

import { LanguagesSchema, ignoredKeyPath, readBlock, type Languages } from "@astral/uadp-core";
import { assumedLanguages } from "./content-language.js";
import {
  clearServiceManifestCache,
  serviceManifest,
  type ManifestReadOptions,
} from "./service-manifest.js";

export interface ServiceLanguageInfo {
  languages: Languages;
  /** false when the block was missing or invalid and §19.11's assumption was used. */
  declared: boolean;
  /** `elevated` gates remote translation (§19.8, privacy before cost). */
  elevated: boolean;
}

/**
 * Clear the cached manifests.
 *
 * Kept under this name because it is what the tests call, but the cache itself
 * now belongs to `service-manifest.ts`: the manifest is read once and both
 * language negotiation and attribution read the same bytes.
 */
export function clearServiceLanguageCache(): void {
  clearServiceManifestCache();
}

/**
 * `languages` + `security_tier` for a service base URL.
 *
 * `baseUrl` is the service root; the manifest is at
 * `/.well-known/uadp.json` beneath it (UADP autodiscovery). A manifest we cannot
 * read lands on §19.11's assumption, which is the conservative direction: the
 * user gets a mark and an offer to translate, never a silent claim that they got
 * what they asked for.
 */
export async function serviceLanguageInfo(
  baseUrl: string,
  opts: ManifestReadOptions = {}
): Promise<ServiceLanguageInfo> {
  return languageInfoFromManifest(await serviceManifest(baseUrl, opts));
}

/**
 * The same answer from a manifest already in hand.
 *
 * Exists so a caller that needs the languages AND the publisher AND the
 * navigation block reads the document once instead of three times — which
 * matters now that a forced re-read exists: three calls with `force` would be
 * three network round trips for one press of a reload button.
 */
export function languageInfoFromManifest(
  manifest: Record<string, unknown> | null
): ServiceLanguageInfo {
  if (!manifest) return { languages: assumedLanguages(), declared: false, elevated: false };
  return readLanguages(manifest);
}

/**
 * Pull `languages` out of a parsed manifest.
 *
 * Exported so the tests can run the real
 * `apps/landing/public/.well-known/uadp.json` through it without a server.
 */
export function readLanguages(manifest: Record<string, unknown>): ServiceLanguageInfo {
  const elevated = manifest.security_tier === "elevated";
  // `readBlock`, not the schema directly (§23.1): this gateway is a client in
  // the field, and a manifest written against a newer vocabulary than this
  // build knows must cost the service the key it added, not its languages.
  // Falling to the §19.11 assumption over an unrecognised key would send every
  // request for that service out asking for English.
  const parsed = readBlock(LanguagesSchema, manifest.languages);
  const ignored = parsed.ignored.map((k) => `languages.${ignoredKeyPath(k)}`);
  if (ignored.length > 0) {
    // A fact about this client, said as one — §23.5. Not an error about the
    // service: from here a field a newer spec added and a publisher's typo are
    // the same thing, and only the publisher's lint can tell them apart.
    console.info(`[content-language] this client does not read: ${ignored.join(", ")}`);
  }
  if (parsed.ok) return { languages: parsed.data, declared: true, elevated };

  if (manifest.languages !== undefined) {
    console.warn(
      `[content-language] ignoring an invalid languages block: ${parsed.issues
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
