import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataStore } from './data';

/**
 * Where an answer lands, and whether the user can see it land.
 *
 * The v0.1.4 report: three questions, no panel on the canvas, one Workspace
 * entry, and a chat that answered as if it had read something. It had. The store
 * held a panel for `astral` created on the first run a day earlier, closed to the
 * sidebar by the user, `hidden: true` — and `addRawData` reuses the panel for a
 * service without ever looking at that flag. Every turn's items merged into a
 * container with no pixels, `refreshedAt` moved, and nothing on screen changed.
 *
 * These tests fix the rule that came out of it: new data never lands somewhere
 * the user cannot see.
 */

function stubWindow() {
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 800 });
}

beforeEach(() => { stubWindow(); dataStore.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

/** The shape a service answers with — one list under one envelope key. */
const answer = (key: string, n: number) => ({
  [key]: Array.from({ length: n }, (_, i) => ({ uadp_type: 'uadp:post', id: `o${i}`, title: `o${i}` })),
});

describe('data arriving for a panel the user closed to the sidebar', () => {
  it('brings the panel back rather than filling it invisibly', () => {
    dataStore.addRawData('astral', answer('items', 2));
    const panelId = dataStore.panels[0].id;
    dataStore.hidePanel(panelId);
    expect(dataStore.panels[0].hidden).toBe(true);

    const landed = dataStore.addRawData('astral', answer('items', 3));

    expect(landed.outcome).toBe('reused');
    expect(landed.panelId).toBe(panelId);
    expect(landed.surfaced).toBe(true);
    expect(dataStore.panels[0].hidden).toBe(false);
  });

  it('keeps the same panel instead of opening a second one for the service', () => {
    // Identity is worth preserving: the sidebar entry the user recognises is
    // this panel, and sessions and synthesis sources refer to it by id.
    dataStore.addRawData('astral', answer('items', 2));
    const panelId = dataStore.panels[0].id;
    dataStore.hidePanel(panelId);

    dataStore.addRawData('astral', answer('items', 3));

    expect(dataStore.panels).toHaveLength(1);
    expect(dataStore.panels[0].id).toBe(panelId);
  });

  it('puts it in front, since it is answering what was just asked', () => {
    dataStore.addRawData('astral', answer('items', 1));
    dataStore.addRawData('herald', answer('articles', 1));
    const astral = dataStore.panels.find(p => p.serviceId === 'astral')!;
    dataStore.hidePanel(astral.id);

    dataStore.addRawData('astral', answer('items', 1));

    const back = dataStore.panels.find(p => p.serviceId === 'astral')!;
    const other = dataStore.panels.find(p => p.serviceId === 'herald')!;
    expect(back.zIndex).toBeGreaterThan(other.zIndex);
  });

  it('does not put it back outside the window it has to be seen in', () => {
    dataStore.addRawData('stream', answer('videos', 1));
    const panelId = dataStore.panels[0].id;
    // Parked near the right edge of a wide window, then hidden; the window is
    // narrow by the time the next answer arrives.
    dataStore.movePanel(panelId, 2400, 1600);
    dataStore.hidePanel(panelId);

    dataStore.addRawData('stream', answer('videos', 1));

    const back = dataStore.panels[0];
    expect(back.hidden).toBe(false);
    expect(back.x).toBeLessThanOrEqual(1280 - 120);
    expect(back.y).toBeLessThanOrEqual(800 - 80);
  });

  it('leaves the position of a panel that is already inside the window alone', () => {
    dataStore.addRawData('stream', answer('videos', 1));
    const panelId = dataStore.panels[0].id;
    dataStore.movePanel(panelId, 300, 120);
    dataStore.hidePanel(panelId);

    dataStore.addRawData('stream', answer('videos', 1));

    expect(dataStore.panels[0].x).toBe(300);
    expect(dataStore.panels[0].y).toBe(120);
  });

  it('opens a minimised panel too, because the new items are what is unreadable', () => {
    dataStore.addRawData('stream', answer('videos', 2));
    const panelId = dataStore.panels[0].id;
    dataStore.toggleMinimize(panelId);
    expect(dataStore.panels[0].minimized).toBe(true);

    const landed = dataStore.addRawData('stream', answer('videos', 2));

    expect(landed.surfaced).toBe(true);
    expect(dataStore.panels[0].minimized).toBe(false);
  });

  it('leaves the stacking order of a visible panel alone', () => {
    dataStore.addRawData('herald', answer('articles', 1));
    dataStore.addRawData('stream', answer('videos', 1));
    const front = dataStore.panels.find(p => p.serviceId === 'stream')!.zIndex;
    const behind = dataStore.panels.find(p => p.serviceId === 'herald')!.zIndex;

    const landed = dataStore.addRawData('herald', answer('articles', 2));

    // An ordinary refresh must not steal the front from a layout the user
    // arranged — only a panel that had to be surfaced earns the bump.
    expect(landed.surfaced).toBe(false);
    expect(dataStore.panels.find(p => p.serviceId === 'herald')!.zIndex).toBe(behind);
    expect(dataStore.panels.find(p => p.serviceId === 'stream')!.zIndex).toBe(front);
  });
});

describe('what the store reports back about a fetch', () => {
  it('says a new panel was opened, and for how many objects', () => {
    const landed = dataStore.addRawData('herald', answer('articles', 20));
    expect(landed.outcome).toBe('created');
    expect(landed.itemCount).toBe(20);
    expect(landed.panelId).toBe(dataStore.panels[0].id);
  });

  it('says an empty answer was empty instead of returning silently', () => {
    // The old `void` return made this indistinguishable from a successful fetch,
    // which is how a turn that rendered nothing left no trace in the chat.
    const landed = dataStore.addRawData('stream', { items: [], total: 0 });
    expect(landed.outcome).toBe('empty');
    expect(landed.itemCount).toBe(0);
    expect(landed.panelId).toBeNull();
    expect(dataStore.panels).toHaveLength(0);
  });

  it('renders a list under any key the agent reads, not just `items`', () => {
    // `articles` was invisible to this store: the envelope was wrapped as a
    // single object, so twenty newspaper pieces drew one row of metadata.
    const landed = dataStore.addRawData('herald', answer('articles', 20));
    expect(landed.itemCount).toBe(20);
    expect(dataStore.panels[0].items).toHaveLength(20);
  });
});
