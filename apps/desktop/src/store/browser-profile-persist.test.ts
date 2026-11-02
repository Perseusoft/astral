import { beforeEach, describe, expect, it } from 'vitest';

import { dataStore, frontmostBrowserPanelId, persistablePanels } from './data';

/**
 * A browser panel's profile survives a restart; an ephemeral panel does not
 * come back at all (decision documented on `persistablePanels`).
 */
describe('browser panel profiles across a restart', () => {
  beforeEach(() => dataStore.clear());

  it('a project panel round-trips with its profile; an ephemeral one is not saved', () => {
    dataStore.spawnBrowserPanel('https://a.test/', { id: 'a', profile: { kind: 'project', id: 'shop', label: 'Shop' } });
    dataStore.spawnBrowserPanel('https://b.test/', { id: 'b', profile: { kind: 'ephemeral' } });
    dataStore.spawnBrowserPanel('https://c.test/', { id: 'c' });

    const saved = JSON.parse(JSON.stringify(persistablePanels(dataStore.panels)));
    expect(saved.map((p: { id: string }) => p.id)).toEqual(['a', 'c']);
    expect(JSON.stringify(saved)).not.toContain('b.test');

    dataStore.clear();
    dataStore.restorePanels(saved);
    expect(dataStore.panels.find((p) => p.id === 'a')!.browserProfile).toEqual({ kind: 'project', id: 'shop', label: 'Shop' });
    expect(dataStore.panels.find((p) => p.id === 'c')!.browserProfile).toBeUndefined();
  });

  it('a default profile is not written onto the panel', () => {
    dataStore.spawnBrowserPanel('https://a.test/', { id: 'a', profile: { kind: 'default' } });
    expect(dataStore.panels[0]).not.toHaveProperty('browserProfile');
  });

  it('restoring an older session drops ephemeral panels and junk profiles', () => {
    const base = { serviceId: 'browser', title: 'B', items: [], viewMode: 'list' as const, hints: {}, x: 0, y: 0, width: 1, height: 1, minimized: false, zIndex: 1, kind: 'browser' as const };
    dataStore.restorePanels([
      { ...base, id: 'e', browserUrl: 'https://e.test/', browserProfile: { kind: 'ephemeral' } },
      { ...base, id: 'j', browserUrl: 'https://j.test/', browserProfile: { kind: 'project', id: '../../etc' } as never },
    ]);
    expect(dataStore.panels.map((p) => p.id)).toEqual(['j']);
    expect(dataStore.panels[0].browserProfile).toBeUndefined();
  });

  it('the hard-reload shortcut targets the frontmost visible browser panel', () => {
    const panels = [
      { id: 'a', kind: 'browser', minimized: false, zIndex: 5 },
      { id: 'b', kind: 'browser', minimized: true, zIndex: 9 },
      { id: 'c', kind: 'data', minimized: false, zIndex: 10 },
      { id: 'd', kind: 'browser', hidden: true, minimized: false, zIndex: 11 },
    ];
    expect(frontmostBrowserPanelId(panels)).toBe('a');
    expect(frontmostBrowserPanelId([])).toBeNull();
  });
});
