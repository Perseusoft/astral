import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

import { dataStore } from './data';
import { focusedPanelId, clearPanelFocus } from './panel-focus';
import { focusFromPage } from './page-focus';

describe('focusFromPage', () => {
  beforeEach(() => {
    const id = focusedPanelId();
    if (id) clearPanelFocus(id);
  });

  it('ignores a tab that is not a panel on the canvas', () => {
    focusFromPage('not-on-canvas');
    expect(focusedPanelId()).toBeNull();
  });

  it('focuses a panel and raises it above the others', () => {
    const back = dataStore.openTestsPanel('a');
    const front = dataStore.openServicesPanel('b');
    const z = (id: string) => dataStore.panels.find((p) => p.id === id)!.zIndex;
    expect(z(back)).toBeLessThan(z(front));
    focusFromPage(back);
    expect(focusedPanelId()).toBe(back);
    expect(z(back)).toBeGreaterThan(z(front));
  });

  it('does not raise a panel that is already in front', () => {
    const front = dataStore.openRequestsPanel('c');
    const before = dataStore.panels.find((p) => p.id === front)!.zIndex;
    focusFromPage(front);
    expect(dataStore.panels.find((p) => p.id === front)!.zIndex).toBe(before);
  });
});
