import { describe, expect, it } from 'vitest';
import {
  activeTabOf,
  cycleTab,
  dropIndexAt,
  findPanelOfTab,
  groupRefusal,
  insertTab,
  isActiveTab,
  isTabGroupDrop,
  isTornOff,
  moveTab,
  panelTabIds,
  panelTabs,
  parseSavedTabs,
  removeTab,
  tabShortcutFor,
  TAB_TEAR_OFF_PX,
} from './browser-tabs';
import type { TabProfile } from './commands';

const tab = (id: string) => ({ id, url: `https://${id}.test/` });
const ids = (tabs: readonly { id: string }[]) => tabs.map((t) => t.id);

describe('panel tabs', () => {
  it('reads a panel saved before tabs as one tab named like the panel', () => {
    const legacy = { id: 'browser-1', kind: 'browser', browserUrl: 'https://old.test/' };
    expect(panelTabs(legacy)).toEqual([{ id: 'browser-1', url: 'https://old.test/' }]);
    expect(activeTabOf(legacy)).toBe('browser-1');
  });

  it('uses activeTabId only when it is one of the tabs', () => {
    const p = { id: 'p', kind: 'browser', browserTabs: [tab('a'), tab('b')], activeTabId: 'b' };
    expect(activeTabOf(p)).toBe('b');
    expect(activeTabOf({ ...p, activeTabId: 'gone' })).toBe('a');
    expect(panelTabIds(p)).toEqual(['a', 'b']);
  });

  it('finds the panel of a tab, by its tabs and not by the panel id', () => {
    const panels = [
      { id: 'a', kind: 'browser', browserTabs: [tab('b')] },
      { id: 'x', kind: 'browser', browserTabs: [tab('a'), tab('c')], activeTabId: 'c' },
      { id: 'n', kind: 'data' },
    ];
    expect(findPanelOfTab(panels, 'a')?.id).toBe('x');
    expect(findPanelOfTab(panels, 'b')?.id).toBe('a');
    expect(findPanelOfTab(panels, 'n')).toBeUndefined();
    expect(isActiveTab(panels, 'c')).toBe(true);
    expect(isActiveTab(panels, 'a')).toBe(false);
  });
});

describe('tab list edits', () => {
  it('inserts after a tab, or at the end', () => {
    expect(ids(insertTab([tab('a'), tab('b')], tab('n'), 'a'))).toEqual(['a', 'n', 'b']);
    expect(ids(insertTab([tab('a'), tab('b')], tab('n')))).toEqual(['a', 'b', 'n']);
    expect(ids(insertTab([tab('a'), tab('b')], tab('n'), 'missing'))).toEqual(['a', 'b', 'n']);
  });

  it('closing the shown tab shows its right neighbour, else its left one', () => {
    const tabs = [tab('a'), tab('b'), tab('c')];
    expect(removeTab(tabs, 'b', 'b').active).toBe('c');
    expect(removeTab(tabs, 'c', 'c').active).toBe('b');
    expect(removeTab(tabs, 'a', 'c')).toEqual({ tabs: [tab('a'), tab('b')], active: 'a' });
  });

  it('closing the last tab leaves nothing, so the panel closes', () => {
    expect(removeTab([tab('a')], 'a', 'a')).toEqual({ tabs: [], active: null });
  });

  it('moves a tab to an index of the list without it', () => {
    const tabs = [tab('a'), tab('b'), tab('c')];
    expect(ids(moveTab(tabs, 'a', 2))).toEqual(['b', 'c', 'a']);
    expect(ids(moveTab(tabs, 'c', 0))).toEqual(['c', 'a', 'b']);
    expect(ids(moveTab(tabs, 'b', 99))).toEqual(['a', 'c', 'b']);
    expect(ids(moveTab(tabs, 'zz', 0))).toEqual(['a', 'b', 'c']);
  });

  it('cycles with wrap-around', () => {
    const tabs = [tab('a'), tab('b'), tab('c')];
    expect(cycleTab(tabs, 'c', 1)).toBe('a');
    expect(cycleTab(tabs, 'a', -1)).toBe('c');
    expect(cycleTab(tabs, 'a', 1)).toBe('b');
  });
});

describe('grouping', () => {
  const browser = (profile?: TabProfile) => ({ id: 'x', kind: 'browser', ...(profile ? { browserProfile: profile } : {}) });

  it('groups only two browser panels', () => {
    expect(isTabGroupDrop(browser(), browser())).toBe(true);
    expect(isTabGroupDrop(browser(), { id: 'd', kind: 'data' })).toBe(false);
    expect(isTabGroupDrop({ id: 'd', kind: 'data' }, browser())).toBe(false);
    expect(isTabGroupDrop(undefined, browser())).toBe(false);
  });

  it('refuses private with normal and two different project jars', () => {
    expect(groupRefusal(browser({ kind: 'ephemeral' }), browser())).toBe('profile');
    expect(groupRefusal(browser(), browser({ kind: 'ephemeral' }))).toBe('profile');
    expect(groupRefusal(browser({ kind: 'project', id: 'shop' }), browser({ kind: 'project', id: 'blog' }))).toBe('profile');
  });

  it('allows the same jar: two normal, two private, the same project', () => {
    expect(groupRefusal(browser(), browser({ kind: 'default' }))).toBeNull();
    expect(groupRefusal(browser({ kind: 'ephemeral' }), browser({ kind: 'ephemeral' }))).toBeNull();
    expect(groupRefusal(browser({ kind: 'project', id: 'shop' }), browser({ kind: 'project', id: 'shop', label: 'Shop' }))).toBeNull();
  });
});

describe('strip geometry', () => {
  const boxes = [{ left: 0, width: 100 }, { left: 100, width: 100 }];

  it('drops before the tab whose middle the pointer has not passed', () => {
    expect(dropIndexAt(10, boxes)).toBe(0);
    expect(dropIndexAt(60, boxes)).toBe(1);
    expect(dropIndexAt(170, boxes)).toBe(2);
  });

  it('tears a tab off only once it is pulled clearly out of the strip', () => {
    const strip = { top: 40, bottom: 72 };
    expect(isTornOff(72 + TAB_TEAR_OFF_PX, strip)).toBe(false);
    expect(isTornOff(73 + TAB_TEAR_OFF_PX, strip)).toBe(true);
    expect(isTornOff(40 - TAB_TEAR_OFF_PX - 1, strip)).toBe(true);
    expect(isTornOff(56, strip)).toBe(false);
  });
});

describe('tab shortcuts', () => {
  const keyOn = (mac: boolean) => (k: string, mods: Partial<KeyboardEvent> = {}, code = '') =>
    tabShortcutFor({ key: k, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods }, mac);
  const key = keyOn(true);

  it('on macOS only Cmd opens and closes tabs (Ctrl+T and Ctrl+W are text-editing keys)', () => {
    expect(key('t', { metaKey: true })).toEqual({ kind: 'new' });
    expect(key('w', { metaKey: true })).toEqual({ kind: 'close' });
    expect(key('T', { ctrlKey: true })).toBeNull();
    expect(key('w', { ctrlKey: true })).toBeNull();
  });

  it('on Windows and Linux only Ctrl opens and closes tabs, and Ctrl+Tab cycles everywhere', () => {
    const win = keyOn(false);
    expect(win('T', { ctrlKey: true })).toEqual({ kind: 'new' });
    expect(win('w', { ctrlKey: true })).toEqual({ kind: 'close' });
    expect(win('t', { metaKey: true })).toBeNull();
    expect(win('Tab', { ctrlKey: true })).toEqual({ kind: 'cycle', step: 1 });
  });

  it('maps Cmd+T, Cmd+W and the tab switches', () => {
    expect(key('t', { metaKey: true })).toEqual({ kind: 'new' });
    expect(key('w', { metaKey: true })).toEqual({ kind: 'close' });
    expect(key('}', { metaKey: true, shiftKey: true }, 'BracketRight')).toEqual({ kind: 'cycle', step: 1 });
    expect(key('{', { metaKey: true, shiftKey: true }, 'BracketLeft')).toEqual({ kind: 'cycle', step: -1 });
    expect(key('Tab', { ctrlKey: true })).toEqual({ kind: 'cycle', step: 1 });
    expect(key('Tab', { ctrlKey: true, shiftKey: true })).toEqual({ kind: 'cycle', step: -1 });
  });

  it('ignores bare keys, Alt (AltGr) combinations and other letters', () => {
    expect(key('t')).toBeNull();
    expect(key('w', { metaKey: true, altKey: true })).toBeNull();
    expect(key('Tab')).toBeNull();
    expect(key('Tab', { metaKey: true })).toBeNull();
    expect(key('n', { metaKey: true, shiftKey: true })).toBeNull();
    expect(key('t', { metaKey: true, shiftKey: true })).toBeNull();
  });
});

describe('saved tabs', () => {
  it('keeps well-formed tabs in order and drops the rest', () => {
    expect(parseSavedTabs([tab('a'), { id: 5, url: 'x' }, { id: 'b' }, tab('a'), tab('c'), null])).toEqual([tab('a'), tab('c')]);
  });

  it('drops tab ids another panel already holds, and returns null for nothing usable', () => {
    expect(parseSavedTabs([tab('a'), tab('b')], new Set(['a']))).toEqual([tab('b')]);
    expect(parseSavedTabs([tab('a')], new Set(['a']))).toBeNull();
    expect(parseSavedTabs('nope')).toBeNull();
    expect(parseSavedTabs([])).toBeNull();
  });
});
