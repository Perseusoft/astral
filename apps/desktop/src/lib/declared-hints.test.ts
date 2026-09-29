import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  attributionRendered,
  providerIdentity,
  resolveServiceTheme,
  type AttributionProof,
} from '@astral/uadp-renderer';
import { declaredHintsFrom } from './declared-hints';

/**
 * The seam where a service's declared identity stops being JSON and starts
 * being paint, on the browser path.
 *
 * It was cut. `/v1/chat` forwarded the publisher, the navigation map and a
 * mark URL, and dropped `ai_hints.rendering` — so the one block the themed
 * region is BUILT from never arrived, `declaredHints` was passed as
 * `undefined`, and every service rendered in Astral's own tokens no matter what
 * it had published. The failure was invisible from either end: the gateway
 * could point at everything it did forward, and the client could point at a
 * resolver that works.
 *
 * So these tests run the real wire shape through the real client step into the
 * real resolver, and assert the thing a screenshot would show — a surface, a
 * lockup, a mark — rather than that a field was copied.
 *
 * The fixture is Astral's own manifest, so the reference service, the gateway's
 * forwarding rule and the renderer are all exercised against the same bytes.
 */

const manifest = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../apps/landing/public/.well-known/uadp.json', import.meta.url)),
    'utf8',
  ),
) as {
  provider: { name: string; domain: string };
  ai_hints: { rendering: Record<string, unknown> };
};

/** A result as `/v1/chat` puts it on the wire, minus the keys under test. */
interface ServiceResult {
  serviceId: string;
  success: boolean;
  data: unknown;
  publisher?: unknown;
  rendering?: unknown;
  mark_url?: string;
}

function chatResult(extra: Partial<ServiceResult> = {}): ServiceResult {
  return {
    serviceId: 'astral',
    success: true,
    data: { items: [{ uadp_type: 'uadp:post', id: 'p1', ts: 0, label: 'A post', ext: {} }] },
    publisher: manifest.provider,
    ...extra,
  };
}

/**
 * The two client steps between the wire and the resolver, exactly as they are
 * written: `InputBar` wraps `rendering` into `declaredHints`, and
 * `FloatingPanel` reads `declaredHints.rendering.theme` back out of it.
 */
function declaredTheme(result: ServiceResult): unknown {
  const hints = declaredHintsFrom(result.rendering);
  return (hints?.rendering as Record<string, unknown> | undefined)?.theme;
}

/** The header has been rendered and names the publisher — the surface's precondition. */
function provenProof(): AttributionProof {
  const identity = providerIdentity(manifest.provider);
  expect(identity).not.toBeNull();
  const proof = attributionRendered(identity, `Data from ${identity!.name} ${identity!.domain}`);
  expect(proof).not.toBeNull();
  return proof!;
}

/** The region `FloatingPanel` would draw for this result, in light mode. */
function region(result: ServiceResult) {
  return resolveServiceTheme(declaredTheme(result), {
    scheme: 'light',
    chromeBackground: '#f5f5f7',
    attribution: provenProof(),
    level: 'full',
    markSrc: result.mark_url ?? null,
  });
}

describe('a result that carries rendering', () => {
  it('paints the publisher’s surface and draws its lockup', () => {
    const resolved = region(chatResult({ rendering: manifest.ai_hints.rendering }));

    expect(resolved.report.valid).toBe(true);
    expect(resolved.report.surfacePainted).toBe(true);
    expect(resolved.report.surfaceRefusedBecause).toBeNull();
    // The lockup is the visible half: a mark box and a wordmark inside the
    // region, above the content. Null here is a region with no identity in it.
    expect(resolved.identity.brand).not.toBeNull();
    expect(resolved.identity.brand!.monogram.length).toBeGreaterThan(0);
  });

  it('forwards the block verbatim, so the renderer judges the bytes the service published', () => {
    // Identity, not equality. The gateway forwards `ai_hints.rendering`
    // unvalidated on purpose — `ServiceThemeSchema` is the trust boundary and
    // refuses a theme whole on one bad value, so anything pre-digested on the
    // way through could only restate that judgement or disagree with it.
    const result = chatResult({ rendering: manifest.ai_hints.rendering });
    expect(declaredHintsFrom(result.rendering)!.rendering).toBe(manifest.ai_hints.rendering);
    expect(declaredTheme(result)).toBe(manifest.ai_hints.rendering.theme);
  });

  it('shows a proxied mark when one travelled, and a monogram when none did', () => {
    // §20.3 — `mark_url` is a URL on Astral's gateway, pointing at bytes the
    // gateway fetched when it read the manifest. Without one the same lockup
    // draws the monogram, which is a complete rendering and not an error.
    const proxied = region(
      chatResult({
        rendering: manifest.ai_hints.rendering,
        mark_url: 'https://gateway.example/v1/mark/0123456789abcdef0123456789abcdef',
      }),
    );
    expect(proxied.report.markSource).toBe('proxy');
    expect(proxied.identity.brand!.markSrc).toBe(
      'https://gateway.example/v1/mark/0123456789abcdef0123456789abcdef',
    );

    const unproxied = region(chatResult({ rendering: manifest.ai_hints.rendering }));
    expect(unproxied.report.markSource).toBe('monogram');
    expect(unproxied.identity.brand!.markSrc).toBeNull();
  });
});

describe('a result that does not', () => {
  it('has no themed region at all — not a partial one', () => {
    const resolved = region(chatResult());

    expect(declaredTheme(chatResult())).toBeUndefined();
    expect(resolved.report.valid).toBe(false);
    expect(resolved.report.surfacePainted).toBe(false);
    expect(resolved.report.surfaceRefusedBecause).toBe('no_theme');
    // No lockup, so no mark box and no wordmark; and `ServiceThemedRegion`
    // hides the page's own menu bar wherever the surface is refused. What is
    // left is Astral's tokens and the attribution line, which is a correct
    // rendering of a service that published no theme.
    expect(resolved.identity.brand).toBeNull();
    expect(resolved.report.markSource).toBeNull();
  });

  it('is not rescued by a mark, because a mark is not an identity', () => {
    // The state this whole change is about: the proxy works, `mark_url`
    // arrives, and there is still nothing on screen — the lockup that would
    // hold the logo only exists inside a region the theme creates.
    const resolved = region(
      chatResult({ mark_url: 'https://gateway.example/v1/mark/0123456789abcdef0123456789abcdef' }),
    );
    expect(resolved.report.surfacePainted).toBe(false);
    expect(resolved.identity.brand).toBeNull();
  });

  it('drops a rendering value that is not a block, rather than storing it', () => {
    for (const value of [undefined, null, 'theme', 42, [], true]) {
      expect(declaredHintsFrom(value)).toBeUndefined();
    }
    // An empty object is a block, and the renderer refuses it on its own terms:
    // there is no `theme` inside it, so there is no surface. The client does not
    // need a second rule for that.
    expect(declaredHintsFrom({})).toEqual({ rendering: {} });
    expect(region(chatResult({ rendering: {} })).report.surfacePainted).toBe(false);
  });
});
