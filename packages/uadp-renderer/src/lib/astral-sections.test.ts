import { describe, expect, it } from 'vitest';
import type { UadpObject } from '@astral/uadp-core';
import {
  ASTRAL_SECTION_ORDER,
  astralExt,
  groupAstralSections,
  hasAstralSections,
  isKnownAstralSection,
} from './astral-sections';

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
