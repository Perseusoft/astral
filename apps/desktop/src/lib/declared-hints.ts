import type { DeclaredHints } from '../store/data';

/**
 * The service's declared render hints, as a transport handed them over.
 *
 * `/v1/chat` sends `rendering` — the manifest's `ai_hints.rendering` block
 * verbatim, which is where `theme` lives — and the panel reads it back as
 * `declaredHints.rendering`. Without it a panel has the publisher's name and no
 * idea what that publisher looks like: `FloatingPanel` finds no `theme`, so the
 * region paints no surface, draws no brand lockup and hides the page's own menu
 * bar. Not a degraded theme — no themed region at all, whatever `mark_url` says,
 * because the theme is what the region is made of and the mark is one thing
 * inside it.
 *
 * Only the block is wrapped; nothing here interprets it. `ServiceThemeSchema`
 * in the renderer is the authority on whether a theme is usable and refuses it
 * whole on one bad value, so a judgement made here could only restate that one
 * or silently disagree with it. Anything that is not a plain object is dropped
 * rather than forwarded, so the store never holds an array or a string where
 * the panel expects a block.
 */
export function declaredHintsFrom(rendering: unknown): DeclaredHints | undefined {
  if (!rendering || typeof rendering !== 'object' || Array.isArray(rendering)) return undefined;
  return { rendering: rendering as Record<string, unknown> };
}
