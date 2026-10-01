import { describe, expect, it } from 'vitest';
import type { UadpObject } from '@astral/uadp-core';
import {
  ASTRAL_SECTION_ORDER,
  DOWNLOAD_GRID,
  astralExt,
  downloadGridColumns,
  downloadGridMaxWidthPx,
  groupAstralSections,
  hasAstralSections,
  isDownloadForPlatform,
  isKnownAstralSection,
  orderDownloads,
} from './astral-sections';
import { ASTRAL_VIEW_CSS } from './astral-styles';

/**
 * The service publishes how it wants to be grouped. These tests are the
 * contract: `/uadp/v1/page` arrives as one mixed list of twenty objects, and the
 * client must put it back into the five sections the manifest declares, in the
 * manifest's order, sorted by `ext.astral.order`.
 */

function obj(
  uadpType: string,
  id: string,
  astral?: Record<string, unknown>,
  extra?: Record<string, unknown>,
): UadpObject {
  return {
    uadp_type: uadpType,
    uadp_version: '1.0',
    id,
    ts: 1790380800,
    label: id,
    ext: astral ? { astral } : {},
    ...extra,
  } as UadpObject;
}

/** The shape of the real feed: five types, deliberately shuffled. */
const feed: UadpObject[] = [
  obj('uadp:download', 'dl_linux_deb', { section: 'downloads', order: 4 }),
  obj('uadp:feature', 'feat_b', { section: 'features', order: 1 }),
  obj('uadp:flow_step', 'flow_render', { section: 'how_it_works', order: 4 }),
  obj('uadp:knowledge_panel', 'astral_overview', { section: 'overview', order: 0 }),
  obj('uadp:content_section', 'proto_b', { section: 'protocol', order: 1 }),
  obj('uadp:flow_step', 'flow_ask', { section: 'how_it_works', order: 0 }),
  obj('uadp:feature', 'feat_a', { section: 'features', order: 0 }),
  obj('uadp:content_section', 'proto_a', { section: 'protocol', order: 0 }),
  obj('uadp:download', 'dl_macos_arm', { section: 'downloads', order: 0 }),
  obj('uadp:flow_step', 'flow_mind', { section: 'how_it_works', order: 1 }),
];

describe('groupAstralSections', () => {
  it('orders sections the way the manifest lists them', () => {
    expect(groupAstralSections(feed).map((g) => g.id)).toEqual([...ASTRAL_SECTION_ORDER]);
  });

  it('sorts items inside a section by ext.astral.order', () => {
    const flow = groupAstralSections(feed).find((g) => g.id === 'how_it_works');
    expect(flow?.items.map((i) => i.id)).toEqual(['flow_ask', 'flow_mind', 'flow_render']);
  });

  it('keeps the knowledge panel first, which is what panel dispatch reads', () => {
    const flat = groupAstralSections(feed).flatMap((g) => g.items);
    expect(flat[0].uadp_type).toBe('uadp:knowledge_panel');
  });

  it('puts an undeclared section after the declared ones instead of dropping it', () => {
    const groups = groupAstralSections([
      ...feed,
      obj('uadp:feature', 'zzz', { section: 'roadmap', order: 0 }),
    ]);
    expect(groups.map((g) => g.id)).toEqual([...ASTRAL_SECTION_ORDER, 'roadmap']);
    expect(groups.at(-1)?.known).toBe(false);
  });

  it('keeps undeclared sections in the order the feed introduces them', () => {
    // Every page of the landing except the index groups under ids of its own.
    // The manifesto's are `intro`, `theses`, `closing`, and sorting those
    // alphabetically opened the document with its closing statement. Feed order
    // is the author's order, which is the same rule `navigation` follows.
    const groups = groupAstralSections([
      obj('uadp:content_section', 'intro', { section: 'intro', order: 0 }),
      obj('uadp:content_section', 'thesis_1', { section: 'theses', order: 0 }),
      obj('uadp:content_section', 'closing', { section: 'closing', order: 0 }),
    ]);
    expect(groups.map((g) => g.id)).toEqual(['intro', 'theses', 'closing']);
  });

  it('collects sectionless items into a trailing group', () => {
    const groups = groupAstralSections([obj('uadp:post', 'loose'), ...feed]);
    expect(groups.at(-1)?.id).toBe('');
    expect(groups.at(-1)?.items.map((i) => i.id)).toEqual(['loose']);
  });

  it('sinks an item with no order to the bottom of its section, keeping feed order for ties', () => {
    const groups = groupAstralSections([
      obj('uadp:feature', 'no_order_1', { section: 'features' }),
      obj('uadp:feature', 'ordered', { section: 'features', order: 3 }),
      obj('uadp:feature', 'no_order_2', { section: 'features' }),
    ]);
    expect(groups[0].items.map((i) => i.id)).toEqual(['ordered', 'no_order_1', 'no_order_2']);
  });

  it('never reshuffles items that declare the same order', () => {
    const groups = groupAstralSections([
      obj('uadp:feature', 'first', { section: 'features', order: 2 }),
      obj('uadp:feature', 'second', { section: 'features', order: 2 }),
    ]);
    expect(groups[0].items.map((i) => i.id)).toEqual(['first', 'second']);
  });

  it('returns an empty list for an empty feed', () => {
    expect(groupAstralSections([])).toEqual([]);
  });
});

describe('hasAstralSections', () => {
  it('is true when any item declares a section', () => {
    expect(hasAstralSections(feed)).toBe(true);
  });

  it('is false for a feed from a service that does not use ext.astral', () => {
    expect(hasAstralSections([obj('uadp:post', 'p1'), obj('uadp:post', 'p2')])).toBe(false);
  });

  it('is false when ext.astral exists but carries no section', () => {
    expect(hasAstralSections([obj('uadp:feature', 'f', { accent: '#FF7A3D' })])).toBe(false);
  });
});

describe('astralExt', () => {
  it('reads the extension block', () => {
    expect(astralExt(obj('uadp:feature', 'f', { section: 'features', accent: '#00C9DB' }))).toEqual({
      section: 'features',
      accent: '#00C9DB',
    });
  });

  it('returns an empty block rather than throwing when ext is absent', () => {
    expect(astralExt({ uadp_type: 'uadp:post' })).toEqual({});
  });
});

describe('isKnownAstralSection', () => {
  it('recognises every declared section and nothing else', () => {
    for (const id of ASTRAL_SECTION_ORDER) expect(isKnownAstralSection(id)).toBe(true);
    expect(isKnownAstralSection('pricing')).toBe(false);
  });
});

/**
 * The downloads section renders whatever a service publishes under its download
 * type, so these are written against counts the landing site does not have.
 * Five is one example of the shape, not the contract.
 */
describe('the downloads grid lays out a set of peers', () => {
  const dl = (id: string, platform?: string): UadpObject =>
    obj('uadp:download', id, { section: 'downloads' }, platform ? { platform } : undefined);

  it('takes a column back for every width band', () => {
    expect(downloadGridColumns(1212, 5)).toBe(3);
    expect(downloadGridColumns(DOWNLOAD_GRID.threeColMinPx, 5)).toBe(3);
    expect(downloadGridColumns(DOWNLOAD_GRID.threeColMinPx - 1, 5)).toBe(2);
    expect(downloadGridColumns(DOWNLOAD_GRID.twoColMinPx, 5)).toBe(2);
    expect(downloadGridColumns(DOWNLOAD_GRID.twoColMinPx - 1, 5)).toBe(1);
    // 320px phone panel, minus the panel's own inset.
    expect(downloadGridColumns(302, 5)).toBe(1);
  });

  it('never opens more columns than there are cards to fill them', () => {
    // A lone download in a third of a maximised panel is the row layout's
    // mistake again: a name at one end, its button a long way from it.
    expect(downloadGridColumns(1212, 1)).toBe(1);
    expect(downloadGridColumns(1212, 2)).toBe(2);
    expect(downloadGridColumns(1212, 9)).toBe(3);
    expect(downloadGridColumns(1212, 0)).toBe(1);
  });

  it('caps a short set at the width the card was designed for', () => {
    expect(downloadGridMaxWidthPx(1)).toBe(DOWNLOAD_GRID.cardMaxPx);
    // Three columns is wider than any panel we draw into, so at a full set the
    // cap is inert and the cards take the panel.
    expect(downloadGridMaxWidthPx(3)).toBeGreaterThan(1212);
  });

  it('never lets a card fall below the width its content needs', () => {
    for (const w of [302, 560, 700, 840, 1000, 1212]) {
      const cols = downloadGridColumns(w, 9);
      const card = (w - (cols - 1) * DOWNLOAD_GRID.gapPx) / cols;
      expect(card).toBeGreaterThanOrEqual(DOWNLOAD_GRID.cardMinPx);
    }
  });

  it('puts the reader’s own builds first and leaves the rest in the service’s order', () => {
    const items = [dl('mac_arm', 'macos'), dl('win', 'windows'), dl('mac_intel', 'macos'), dl('deb', 'linux')];
    expect(orderDownloads(items, 'windows').map((i) => i.id)).toEqual(['win', 'mac_arm', 'mac_intel', 'deb']);
    // Two matches is the normal case on macOS, not an error: the UA names an OS
    // and never a chip, so both builds genuinely match and both are hoisted.
    expect(orderDownloads(items, 'macos').map((i) => i.id)).toEqual(['mac_arm', 'mac_intel', 'win', 'deb']);
  });

  it('changes nothing when the platform is unknown or matches none of them', () => {
    const items = [dl('mac_arm', 'macos'), dl('win', 'windows')];
    expect(orderDownloads(items, null).map((i) => i.id)).toEqual(['mac_arm', 'win']);
    expect(orderDownloads(items, 'android').map((i) => i.id)).toEqual(['mac_arm', 'win']);
    expect(isDownloadForPlatform(dl('x'), 'macos')).toBe(false);
    expect(isDownloadForPlatform(dl('mac_arm', 'macos'), null)).toBe(false);
  });

  it('keeps the download button on the 44px touch floor', () => {
    // It carries a min-height of its own for the pointer case, and a class
    // selector outranks the element selector the floor is written with — which
    // is exactly how it came out 34px tall on a phone the first time. The
    // coarse block has to name it.
    const coarse = ASTRAL_VIEW_CSS.slice(ASTRAL_VIEW_CSS.indexOf('@media (pointer: coarse)'));
    const block = coarse.slice(0, coarse.indexOf('\n}'));
    expect(block).toContain('.uadp-astral-dl-get');
    expect(block).toMatch(/min-height: 44px/);
  });

  it('styles a card dispatched on its own as well as one inside the grid', () => {
    // Both selector forms: inside the grouped view the card is a descendant of
    // .uadp-astral; dispatched alone it carries both classes on one element.
    expect(ASTRAL_VIEW_CSS).toContain('.uadp-astral.uadp-astral-dl,');
    expect(ASTRAL_VIEW_CSS).toContain('.uadp-astral .uadp-astral-dl {');
  });
});
