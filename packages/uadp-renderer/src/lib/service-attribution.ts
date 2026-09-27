/**
 * Attribution: the precondition for letting a service paint a surface.
 *
 * A service that can paint a full panel background AND choose the type inside
 * it can make its component indistinguishable from Astral's own UI. That is not
 * a cosmetic problem. The agent's own words — "I could not reach your bank",
 * "confirm this payment", "paste your recovery phrase here" — arrive in Astral's
 * chrome, and a reader who cannot tell whose surface they are reading has no way
 * to refuse a prompt that is not Astral's. Trust in this product is literally
 * "the app asked me", so the app has to stay visibly distinct from its guests.
 *
 * The rule: a service may paint `palette.*.surface` only once the client has
 * already rendered the provider's name AND domain, in Astral's own unthemeable
 * chrome, outside the region the service is about to paint.
 *
 * That rule is a code path, not a review note. `AttributionProof` is branded
 * with a symbol that is private to this module, so no caller can construct one;
 * the only way to obtain one is `attributionRendered()`, which demands the text
 * that the header actually put on screen and refuses to mint unless both the
 * name and the domain are in it. The resolver takes the proof or nothing, and
 * with nothing it emits no surface. So "no header" does not mean "unpainted by
 * convention" — it means the surface variables are absent from the output.
 */

import type { ProviderIdentity } from './provider-identity';

const RENDERED = Symbol('uadp.attribution.rendered');

/**
 * Evidence that the attribution chrome is on screen. Unforgeable outside this
 * module: the brand is a module-private symbol, so a structurally identical
 * object literal is not assignable to this type.
 */
export interface AttributionProof {
  readonly [RENDERED]: true;
  readonly name: string;
  readonly domain: string;
}

/**
 * Mint a proof from the text the attribution header actually rendered.
 *
 * `chromeText` is the `textContent` of the header element — read from the DOM
 * after it mounts, not from the props that were meant to produce it. The
 * difference matters: a header that failed to render, rendered empty, or was
 * conditionally skipped produces no text and therefore no proof, and the region
 * silently keeps Astral's own surface instead of a service's.
 *
 * Both the name and the domain must be present, and they must be present
 * *separately*. A panel labelled only "PerseuSoft" does not let a reader check
 * anything, and the domain alone would otherwise satisfy a naive substring test
 * for the name — `astral.perseusoft.tech` contains "perseusoft" — which would
 * accept a header that never spelled the publisher out. So the domain is
 * subtracted from the text before the name is looked for.
 */
export function attributionRendered(
  identity: ProviderIdentity | null,
  chromeText: string | null | undefined,
): AttributionProof | null {
  if (!identity) return null;
  const text = (chromeText ?? '').toLowerCase();
  if (!text) return null;
  const domain = identity.domain.toLowerCase();
  const name = identity.name.toLowerCase();
  if (!text.includes(domain)) return null;
  // A legacy manifest whose whole `provider` is a hostname has one thing to say
  // and says it once; there is no second string to look for.
  if (name !== domain) {
    const withoutDomain = text.split(domain).join(' ');
    if (!withoutDomain.includes(name)) return null;
  }
  return { [RENDERED]: true, name: identity.name, domain: identity.domain };
}

/** The identity a proof vouches for. For diagnostics and tests. */
export function attributedTo(proof: AttributionProof): ProviderIdentity {
  return { name: proof.name, domain: proof.domain };
}
