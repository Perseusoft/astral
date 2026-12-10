import { describe, expect, it } from 'vitest';
import { activePanelId, buildWorkspaceSnapshot, planRestore } from './session-restore';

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
