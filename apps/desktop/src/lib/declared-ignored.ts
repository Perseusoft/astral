/**
 * What this build of Astral did not read in what a service declared (§23.5).
 *
 * The inspector's "declared by the service" pane shows a manifest's blocks
 * verbatim. Next to them belongs the one honest footnote a client can add:
 * which of those keys and words this client does not act on. A publisher
 * reading it sees, in one line, that the field they added is arriving intact
 * and that this particular reader is behind — which is a fact about Astral,
 * not a defect in their manifest.
 *
 * **It is read, not collected.** The menu model and the theme resolver each
 * carry their own `ignored` list, and this does not reach into either. It runs
 * the same `readBlock` over the same raw blocks the panel is holding, which is
 * what makes the answer identical: one reader, one schema, the same bytes. The
 * alternative — threading a report out of a Solid region whose theme
 * resolution is gated on attribution, and out of a menu built per language —
 * would make the pane depend on whether the surface happened to be painted.
 * An ignored key is a fact about the document, and the document is here.
 *
 * Three things it must not do, all from §23.5:
 *   - it must not call this an error, or attribute it to the service;
 *   - it must not change what is rendered, anywhere;
 *   - it must not show the ignored key's VALUE. `ignoredKeyPath` gives a place
 *     and, for a word from a closed list, the word — and nothing else.
 */

import {
  I18nOverlaySchema,
  NavigationSchema,
  ServiceThemeSchema,
  ignoredKeyPath,
  readBlock,
} from '@astral/uadp-core';
import type { FloatingPanel } from '../store/data';

/** One block of a manifest, named the way the manifest names it. */
interface DeclaredBlock {
  /** The path a reader would follow in the manifest to find it. */
  prefix: string;
  schema: Parameters<typeof readBlock>[0];
  raw: unknown;
}

function blocksOf(panel: FloatingPanel): DeclaredBlock[] {
  const rendering = panel.declaredHints?.rendering as Record<string, unknown> | undefined;
  // `languages` is deliberately absent: the panel keeps the negotiated result,
  // not the block the gateway read, so there is nothing on this side to
  // re-read. The gateway says what it ignored there, in its own log.
  return [
    { prefix: 'navigation', schema: NavigationSchema, raw: panel.navigation },
    { prefix: 'i18n', schema: I18nOverlaySchema, raw: panel.manifestI18n },
    { prefix: 'ai_hints.rendering.theme', schema: ServiceThemeSchema, raw: rendering?.theme },
  ];
}

/**
 * Every key and word this client read past, in this panel's declarations, as
 * paths into the manifest: `navigation.nodes[3].short_lable`,
 * `ai_hints.rendering.theme.motion.entrance: blur`.
 *
 * Empty for a service whose manifest this build understands completely, which
 * is the normal case and renders as nothing at all.
 */
export function declaredIgnored(panel: FloatingPanel): string[] {
  const out: string[] = [];
  for (const { prefix, schema, raw } of blocksOf(panel)) {
    if (raw === undefined || raw === null) continue;
    for (const k of readBlock(schema, raw).ignored) out.push(`${prefix}.${ignoredKeyPath(k)}`);
  }
  return out;
}
