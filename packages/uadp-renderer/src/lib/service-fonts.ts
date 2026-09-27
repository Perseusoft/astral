/**
 * Resolving a service's declared typeface against fonts we already have.
 *
 * A UADP service names a font family in its manifest (`theme.typography.body`
 * and friends). This module is the only place that turns such a name into
 * something a browser will render, and it does so by *lookup*, never by fetch.
 *
 * Why no network, ever — and this is settled, not a trade-off to reopen:
 *
 *   1. A per-service font request is a beacon. The request itself tells whoever
 *      serves the file that this user, at this IP, at this moment, is looking
 *      at this service's content inside Astral. That is exactly the kind of
 *      read-receipt the protocol exists to avoid: UADP moves data, it does not
 *      hand out attendance records.
 *   2. It is a fingerprinting surface. Which faces resolve, in what order, at
 *      what latency, is a per-device signal a service should not get to sample.
 *   3. The packaged build's CSP (`style-src`/`font-src`) blocks it anyway, so a
 *      remote face is not "degraded typography", it is a silent no-op that only
 *      shows up as a layout shift in production and never in dev.
 *
 * So `provider` — `google` or `system`, per the schema — is read as intent, not
 * as an instruction. A family is honoured when, and only when, it is in
 * `BUNDLED_FAMILIES`: the faces this app actually ships. Everything else lands
 * on the bundled stack for the CSS generic the service asked for, which is
 * local by construction (app-bundled faces, then the platform UI font, then a
 * CSS generic). No `@font-face` is ever emitted from service data.
 */

import type { FontFace, FontGeneric } from '@astral/uadp-core';
import { MONO_STACK } from './astral-styles';

/**
 * The fallback stacks. Every entry resolves without a byte leaving the device:
 * a face bundled with the app, a face shipped by the OS, or a CSS generic.
 */
export const BUNDLED_STACKS: Record<FontGeneric, string> = {
  'sans-serif': "'Space Grotesk', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  'system-ui': "system-ui, -apple-system, 'Segoe UI', Roboto, ui-sans-serif, sans-serif",
  serif: "ui-serif, Georgia, 'Times New Roman', serif",
  monospace: MONO_STACK,
};

/** What the app falls back to when the service said nothing useful at all. */
export const DEFAULT_BODY_STACK = BUNDLED_STACKS['sans-serif'];

/**
 * The closed set: families this app bundles, keyed by lower-cased name.
 *
 * Adding a row here is a build decision — it means shipping the woff2 — not a
 * protocol decision. `apps/desktop/src/index.css` imports both of these from
 * `@fontsource`, which is what makes them present offline and CSP-clean.
 */
const BUNDLED_FAMILIES: Record<string, { family: string; generic: FontGeneric }> = {
  'space grotesk': { family: 'Space Grotesk', generic: 'sans-serif' },
  'jetbrains mono': { family: 'JetBrains Mono', generic: 'monospace' },
};

export interface ResolvedFontFace {
  /** A complete `font-family` value, safe to hand to CSS. */
  stack: string;
  /** True when the declared family is one we bundle; false when we substituted. */
  bundled: boolean;
  /** The family the service asked for, for reporting a substitution. */
  requested: string | null;
}

/** Families the app bundles, for tests and for the report string. */
export function bundledFamilies(): string[] {
  return Object.values(BUNDLED_FAMILIES).map((f) => f.family);
}

/**
 * Turn a declared face into a font stack.
 *
 * The declared family is quoted only after it has matched the closed set, so
 * the string that reaches CSS is one of ours — a name from `BUNDLED_FAMILIES`,
 * not the service's bytes. The schema already rejects quotes, slashes and
 * parentheses in a family name; this makes that defence structural rather than
 * merely upstream.
 */
export function resolveFontFace(
  face: FontFace | undefined,
  fallbackGeneric: FontGeneric = 'sans-serif',
): ResolvedFontFace {
  if (!face) {
    return { stack: BUNDLED_STACKS[fallbackGeneric], bundled: false, requested: null };
  }
  const hit = BUNDLED_FAMILIES[face.family.trim().toLowerCase()];
  if (hit) {
    return { stack: BUNDLED_STACKS[hit.generic], bundled: true, requested: face.family };
  }
  // Unknown family: honour the generic it asked for, which is still a local
  // stack, and report the substitution so the UI can be honest about it.
  const generic = BUNDLED_STACKS[face.generic] ? face.generic : fallbackGeneric;
  return { stack: BUNDLED_STACKS[generic], bundled: false, requested: face.family };
}
