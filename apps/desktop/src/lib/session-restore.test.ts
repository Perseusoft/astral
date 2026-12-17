import { describe, expect, it } from 'vitest';
import { activePanelId, buildWorkspaceSnapshot, isOneShotUrl, planRestore, restorableUrl } from './session-restore';

const panel = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'browser', minimized: false, zIndex: 1, browserUrl: 'https://start.example/', ...over,
});

describe('buildWorkspaceSnapshot', () => {
  it('keeps tab order and records the frontmost visible panel', () => {
    const snap = buildWorkspaceSnapshot(
      [panel('a', { zIndex: 3 }), panel('b', { zIndex: 5 }), panel('c', { zIndex: 9, hidden: true })],
      10,
    );
    expect(snap.panels.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(snap.activeId).toBe('b');
    expect(snap.nextZ).toBe(10);
  });
  it('saves a browser tab at the URL it is on now', () => {
    const snap = buildWorkspaceSnapshot([panel('a'), panel('d', { kind: 'data' })], 3, {
      currentUrl: (id) => (id === 'a' ? 'https://now.example/page' : null),
    });
    expect(snap.panels[0].browserUrl).toBe('https://now.example/page');
    expect(snap.panels[1].browserUrl).toBe('https://start.example/');
  });
  it('leaves ephemeral browser tabs out', () => {
    const snap = buildWorkspaceSnapshot([panel('a'), panel('e', { browserProfile: { kind: 'ephemeral' } })], 3);
    expect(snap.panels.map((p) => p.id)).toEqual(['a']);
  });
  it('an empty canvas is a valid snapshot', () => {
    const snap = buildWorkspaceSnapshot([], 1);
    expect(snap.panels).toEqual([]);
    expect(snap.activeId).toBeNull();
  });
  it('activePanelId ignores minimized and hidden panels', () => {
    expect(activePanelId([panel('a', { minimized: true, zIndex: 9 }), panel('b', { zIndex: 2 })])).toBe('b');
  });
});

describe('buildWorkspaceSnapshot with tabs (#214)', () => {
  type Tabbed = ReturnType<typeof panel> & { browserTabs: { id: string; url: string }[]; activeTabId: string };
  const tabbed = panel('p', {
    browserTabs: [
      { id: 'p', url: 'https://one.test/' },
      { id: 't2', url: 'https://two.test/' },
    ],
    activeTabId: 't2',
  }) as Tabbed;

  it('saves every tab of a panel at its live URL, in order, with the shown one', () => {
    const snap = buildWorkspaceSnapshot([tabbed], 3, {
      currentUrl: (id) => (id === 't2' ? 'https://two.test/now' : id === 'p' ? 'https://one.test/cb?code=x' : null),
    });
    const saved = snap.panels[0] as Tabbed;
    expect(saved.browserTabs).toEqual([
      { id: 'p', url: 'https://one.test/cb' },
      { id: 't2', url: 'https://two.test/now' },
    ]);
    expect(saved.activeTabId).toBe('t2');
    // An older build reads browserUrl: it gets the first tab's page.
    expect(saved.browserUrl).toBe('https://one.test/cb');
  });

  it('keeps a tab URL it has no live one for, and repairs a stale active id', () => {
    const snap = buildWorkspaceSnapshot([{ ...tabbed, activeTabId: 'gone' }], 3);
    const saved = snap.panels[0] as Tabbed;
    expect(saved.browserTabs).toEqual(tabbed.browserTabs);
    expect(saved.activeTabId).toBe('p');
  });

  it('leaves a private panel out with all its tabs', () => {
    const snap = buildWorkspaceSnapshot([{ ...tabbed, browserProfile: { kind: 'ephemeral' } }], 3);
    expect(snap.panels).toEqual([]);
  });

  it('saves a panel without tabs exactly as before', () => {
    const snap = buildWorkspaceSnapshot([panel('a')], 3, { currentUrl: () => 'https://now.example/' });
    expect(snap.panels[0]).not.toHaveProperty('browserTabs');
    expect(snap.panels[0].browserUrl).toBe('https://now.example/');
  });
});

describe('planRestore', () => {
  const saved = { panels: [panel('a'), panel('b')], nextZ: 7, activeId: 'b' };
  it('continue restores the panels and the active tab', () => {
    const plan = planRestore('continue', saved);
    expect(plan?.panels.map((p) => p.id)).toEqual(['a', 'b']);
    expect(plan?.activeId).toBe('b');
    expect(plan?.nextZ).toBe(7);
  });
  it('fresh restores nothing', () => {
    expect(planRestore('fresh', saved)).toBeNull();
  });
  it('drops an active id that no longer exists and a malformed arrangement', () => {
    const plan = planRestore('continue', { ...saved, activeId: 'gone', arrangement: { id: 'x' } as never });
    expect(plan?.activeId).toBeNull();
    expect(plan?.arrangement).toBeNull();
  });
  it('keeps a valid arrangement', () => {
    const arrangement = { id: 'quadrants', canvas: { width: 900, height: 600 } } as never;
    expect(planRestore('continue', { ...saved, arrangement })?.arrangement).toEqual(arrangement);
  });
  it('nothing saved restores nothing', () => {
    expect(planRestore('continue', null)).toBeNull();
    expect(planRestore('continue', { panels: [] })).toBeNull();
  });
});

describe('sign-in return URLs', () => {
  it('recognises one-shot parameters in the query and the fragment', () => {
    for (const u of [
      'https://app.example/cb?code=1&state=2',
      'https://app.example/cb#access_token=t',
      'https://app.example/cb#/x?id_token=t',
      'https://idp.example/acs?SAMLResponse=PHN',
      'https://app.example/a?session=1',
      'https://app.example/a?ticket=ST-1',
    ]) expect(isOneShotUrl(u), u).toBe(true);
    for (const u of ['https://example.com/search?q=code', 'https://example.com/a#section', 'nope']) expect(isOneShotUrl(u), u).toBe(false);
  });
  it('saves such a tab at its origin and path, without query or fragment', () => {
    expect(restorableUrl('https://app.example/cb?code=1#x')).toBe('https://app.example/cb');
    expect(restorableUrl('https://app.example/p?q=1')).toBe('https://app.example/p?q=1');
  });
  it('the snapshot strips the callback parameters', () => {
    const snap = buildWorkspaceSnapshot([panel('a')], 2, { currentUrl: () => 'https://app.example/cb?code=secret&state=s' });
    expect(snap.panels[0].browserUrl).toBe('https://app.example/cb');
  });
});
