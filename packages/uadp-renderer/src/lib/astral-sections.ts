/**
 * Grouping for Astral's own UADP service (`service_id: "astral"`).
 *
 * The `/uadp/v1/page` endpoint returns one mixed feed of five schema types.
 * Its manifest states how it wants to be presented
 * (`ai_hints.rendering.config`):
 *
 *   group_by: "$.ext.astral.section"
 *   sort:     "$.ext.astral.order asc"
 *   sections: overview → how_it_works → features → protocol → downloads
 *
 * This module is that contract in code: it is the client obeying the service,
 * which is the whole point of the feature. Nothing here is Astral-only in
 * spirit — any service can publish the same `ext` shape — but the keys are
 * namespaced `ext.astral`, so the reader lives with the service that declares
 * them.
 */

import type { UadpObject } from '@astral/uadp-core';

// ---------------------------------------------------------------------------
// ext.astral — the service's own extension block
// ---------------------------------------------------------------------------

/** `ext.astral.resolve` on `uadp:download`: where the real version lives. */
export interface AstralResolve {
  /** JSON release manifest: `{ version, date?, notes?, base_url, assets{} }`. */
  manifest_url: string;
  /** Key into the manifest's `assets` map for this installer. */
  asset_key: string;
  /** Documented template, e.g. `{base_url}/{assets.macos_arm}` — never parsed. */
  url?: string;
}

/** The `ext.astral` block carried by every object this service returns. */
export interface AstralExt {
  section?: string;
  order?: number;
  accent?: string;
  icon?: string;
  // overview
  tagline?: string;
  status?: string;
  playground_url?: string;
  protocol_repo?: string;
  // flow_step
  subsystem?: string;
  services?: string[];
  // feature
  url_label?: string;
  // content_section
  code?: string[];
  // download
  resolve?: AstralResolve;
  unsigned?: boolean;
  os_warning?: string;
  install_hint?: string;
}

/** Read `ext.astral` off a UADP object without widening anything to `any`. */
export function astralExt(item: UadpObject | Record<string, unknown>): AstralExt {
  const ext = (item as { ext?: Record<string, unknown> }).ext;
  if (!ext || typeof ext !== 'object') return {};
  const astral = (ext as Record<string, unknown>).astral;
  if (!astral || typeof astral !== 'object') return {};
  return astral as AstralExt;
}

// ---------------------------------------------------------------------------
// Section order — the manifest's own sequence
// ---------------------------------------------------------------------------

/**
 * `ai_hints.rendering.config.sections[]`, in the order the service lists them.
 * The overview leads because it answers "what is Astral?"; downloads close
 * because they are the call to action.
 */
export const ASTRAL_SECTION_ORDER = [
  'overview',
  'how_it_works',
  'features',
  'protocol',
  'downloads',
] as const;

export type AstralSectionId = (typeof ASTRAL_SECTION_ORDER)[number];

/** The presentation the manifest names for each declared section. */
export const ASTRAL_SECTION_PRESENTATION: Record<AstralSectionId, string> = {
  overview: 'hero',
  how_it_works: 'stepper',
  features: 'grid',
  protocol: 'prose',
  downloads: 'download_list',
};

export interface AstralSectionGroup {
  /** Raw `ext.astral.section` value. */
  id: string;
  /** True when the manifest declares this section (and we know its layout). */
  known: boolean;
  /** Items, sorted by `ext.astral.order` ascending. */
  items: UadpObject[];
}

function knownIndex(section: string): number {
  return (ASTRAL_SECTION_ORDER as readonly string[]).indexOf(section);
}

/** True when this section id appears in the manifest's declared sequence. */
export function isKnownAstralSection(section: string): section is AstralSectionId {
  return knownIndex(section) !== -1;
}

/**
 * True when the feed carries `ext.astral.section`, i.e. it wants the grouped
 * presentation rather than one component per item.
 */
export function hasAstralSections(items: readonly UadpObject[]): boolean {
  return items.some((item) => typeof astralExt(item).section === 'string');
}

/**
 * Group a mixed feed by `ext.astral.section`.
 *
 * - Known sections come first, in the manifest's order.
 * - Unknown sections follow, in the order the feed introduces them, still
 *   rendered rather than dropped: a service that adds a sixth section should
 *   degrade to a readable list, not disappear.
 *
 *   Feed order and not alphabetical, which is what this did until the landing
 *   published a second page. The index groups into the five declared sections;
 *   every other page — the manifesto, the protocol spec — groups under ids of
 *   its own (`intro`, `theses`, `closing`), and sorting those by name opened a
 *   manifesto with its closing statement. Declaration order is the author's
 *   ordering of their own document, exactly as it is in `navigation`, and
 *   alphabetising it is the client overruling them about their own page.
 * - Items with no section land in a trailing group with an empty id.
 * - Within a group, `ext.astral.order` ascending. A missing order sinks to the
 *   bottom, and ties keep feed order — never reshuffle equal items.
 */
export function groupAstralSections(items: readonly UadpObject[]): AstralSectionGroup[] {
  const buckets = new Map<string, { item: UadpObject; index: number }[]>();

  items.forEach((item, index) => {
    const section = astralExt(item).section ?? '';
    const bucket = buckets.get(section);
    if (bucket) bucket.push({ item, index });
    else buckets.set(section, [{ item, index }]);
  });

  /** Where each section first appears in the feed — the author's own sequence. */
  const introduced = new Map<string, number>();
  [...buckets.keys()].forEach((id, index) => introduced.set(id, index));

  const groups: AstralSectionGroup[] = [];
  for (const [id, entries] of buckets) {
    entries.sort((a, b) => {
      const ao = astralExt(a.item).order;
      const bo = astralExt(b.item).order;
      const av = typeof ao === 'number' ? ao : Number.POSITIVE_INFINITY;
      const bv = typeof bo === 'number' ? bo : Number.POSITIVE_INFINITY;
      if (av !== bv) return av - bv;
      return a.index - b.index;
    });
    groups.push({
      id,
      known: isKnownAstralSection(id),
      items: entries.map((e) => e.item),
    });
  }

  groups.sort((a, b) => {
    const ai = knownIndex(a.id);
    const bi = knownIndex(b.id);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    // Both unknown: sectionless last, otherwise the order the feed introduced them.
    if (a.id === '') return 1;
    if (b.id === '') return -1;
    return (introduced.get(a.id) ?? 0) - (introduced.get(b.id) ?? 0);
  });

  return groups;
}

// ---------------------------------------------------------------------------
// The downloads grid
// ---------------------------------------------------------------------------

/**
 * How a service's download options lay out, and in what order.
 *
 * Here rather than inside the component because both are decisions about the
 * SET rather than about one object, and both are worth being able to test
 * without a browser. The component measures its panel and hands the width over.
 */
export const DOWNLOAD_GRID = {
  /** Below this a card cannot hold its detail, its button and its warning line. */
  cardMinPx: 270,
  threeColMinPx: 840,
  twoColMinPx: 560,
  /**
   * Three is the cap on purpose. A fourth column on a maximised panel buys
   * nothing — the cards stop gaining useful width, and a set of five lays out
   * 4 + 1, which reads as one straggler rather than as a set of peers.
   */
  maxCols: 3,
  /**
   * How wide one card may get. Only bites when a service publishes fewer
   * options than there are columns: a single download stretched across a
   * maximised panel is the row layout's mistake all over again, a name at one
   * end and its own button a long way from it.
   */
  cardMaxPx: 420,
  gapPx: 10,
} as const;

/**
 * Columns for a panel this wide holding this many options.
 *
 * Never more columns than there are cards, which is what keeps a service with
 * one download from getting a one-third-width card and two thirds of nothing.
 */
export function downloadGridColumns(widthPx: number, count: number): number {
  const byWidth =
    widthPx >= DOWNLOAD_GRID.threeColMinPx
      ? DOWNLOAD_GRID.maxCols
      : widthPx >= DOWNLOAD_GRID.twoColMinPx
        ? 2
        : 1;
  return Math.max(1, Math.min(byWidth, count));
}

/** The grid's own width cap, so a short set does not stretch across the panel. */
export function downloadGridMaxWidthPx(columns: number): number {
  return columns * DOWNLOAD_GRID.cardMaxPx + (columns - 1) * DOWNLOAD_GRID.gapPx;
}

/**
 * Does this object name the platform the reader is on?
 *
 * Platform only. `detectDevicePlatform()` answers an OS and nothing finer — a
 * user-agent string on an Apple Silicon Mac still says "Intel Mac OS X" — so a
 * service publishing two macOS builds genuinely has two matching options and
 * this says so for both. Picking one of them, from a signal that does not carry
 * the answer, would be worse than letting the reader read the architecture off
 * the card: it is the one thing they know and we do not.
 */
export function isDownloadForPlatform(item: UadpObject, platform: string | null): boolean {
  if (!platform) return false;
  const declared = (item as unknown as { platform?: unknown }).platform;
  return typeof declared === 'string' && declared === platform;
}

/**
 * The reader's own builds first, everything else after, each half in the order
 * the service published it.
 *
 * The one place this view reorders a service's own content, and it earns it:
 * the card someone wants is the first their eye lands on. Nothing is removed,
 * dimmed or collapsed to achieve it — the other four stay fully available,
 * because an older Mac, a VM or a machine you are downloading FOR are all
 * reasons to want one of them.
 */
export function orderDownloads(
  items: readonly UadpObject[],
  platform: string | null,
): UadpObject[] {
  const mine = items.filter((item) => isDownloadForPlatform(item, platform));
  const rest = items.filter((item) => !isDownloadForPlatform(item, platform));
  return [...mine, ...rest];
}
