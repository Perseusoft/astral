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
 * That rule is a code path, not a review note — and it is checked at both times
 * a check can happen, because each one alone leaves a gap.
 *
 * **Compile time.** `AttributionProof` is branded with a symbol private to this
 * module, so a structurally identical object literal is not assignable to it: a
 * caller that hand-rolls a proof does not build.
 *
 * **Run time.** Types are erased, so the brand alone protects nothing that the
 * type checker did not get to see. One `as never`, one `JSON.parse` of a cached
 * panel, one trip through a reactive store that returns a proxy, and a plain
 * object would arrive where a proof is expected with every test still green. So
 * the *identity* of every proof minted here is also recorded in a module-private
 * `WeakSet`, and {@link isAttributionProof} — which the resolver calls before it
 * paints anything — interrogates that set rather than the object. A set nothing
 * outside this file can name is a set nothing outside this file can add to, so
 * the only values that pass are the ones {@link attributionRendered} returned:
 * a literal is refused, a spread copy is refused (same shape, new identity), a
 * serialised-and-revived proof is refused (neither a symbol key nor an object
 * identity survives JSON). Every one of those failures is a refusal to paint,
 * never an unchecked paint — the mechanism fails closed by construction.
 *
 * Minted proofs are frozen, so the name and domain a proof vouches for cannot be
 * swapped out after the set has accepted it.
 *
 * One limit, stated rather than glossed: this module can only verify what it is
 * handed. `attributionRendered` cannot know that its `chromeText` argument really
 * came from a node on screen — it trusts its caller for that one fact, and the
 * caller is `ServiceThemedRegion`, which reads `textContent` off the mounted
 * header and re-reads it whenever the header could have changed. That handoff is
 * the boundary of what code here can enforce; everything on this side of it is
 * enforced, at runtime, and not by convention.
 */

import type { ProviderIdentity } from './provider-identity';

const RENDERED = Symbol('uadp.attribution.rendered');

/**
 * The proofs this module has actually minted, by object identity.
 *
 * `WeakSet` and not `Set` so that holding the registry never keeps a panel's
 * proof — or the closure around it — alive after the region is gone.
 */
const MINTED = new WeakSet<object>();

/**
 * Evidence that the attribution chrome is on screen.
 *
 * Unforgeable in two independent ways: the brand is a module-private symbol, so
 * a structurally identical object literal is not *assignable* to this type; and
 * only minted instances are in `MINTED`, so a structurally identical object is
 * not *accepted* either, however it got past the type checker.
 */
export interface AttributionProof {
  readonly [RENDERED]: true;
  readonly name: string;
  readonly domain: string;
}

/**
 * Whether a value is a proof this module really minted.
 *
 * This is the runtime half of the guarantee, and the resolver's actual gate.
 * Membership is by object identity, so it answers the question that matters —
 * "did `attributionRendered` return this exact object?" — rather than the
 * question a shape check would answer, which any caller can arrange to pass.
 */
export function isAttributionProof(value: unknown): value is AttributionProof {
  return typeof value === 'object' && value !== null && MINTED.has(value);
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
  // Frozen before it is registered: what the set vouches for is what a reader
  // was shown, and it stays that way for the lifetime of the object.
  const proof: AttributionProof = Object.freeze({
    [RENDERED]: true as const,
    name: identity.name,
    domain: identity.domain,
  });
  MINTED.add(proof);
  return proof;
}

/**
 * The identity a proof vouches for, or null when the value is not a proof this
 * module minted. For diagnostics and tests — the gate is `isAttributionProof`,
 * which the resolver calls; this only reports.
 */
export function attributedTo(proof: unknown): ProviderIdentity | null {
  if (!isAttributionProof(proof)) return null;
  return { name: proof.name, domain: proof.domain };
}
