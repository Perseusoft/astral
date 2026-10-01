import { describe, expect, it } from 'vitest';
import { dataStore, type FloatingPanel } from './data';

/**
 * A saved panel can describe work that only existed inside a running process.
 *
 * Restored verbatim, `refresh: pending` waits on a watchdog that died with the
 * window and `synthesis: streaming` waits on a token stream that will never
 * emit again. Both then claim to be in progress for the rest of the session,
 * which is the exact shape of "looks like a hung app" — and worse than an
 * error, because an error ends.
 *
 * This matters more now than it did: every press of a destination in a
 * service's own menu arms a refresh, so `pending` is no longer something only
 * the reload button can produce.
 */
function panel(over: Partial<FloatingPanel>): FloatingPanel {
  return {
    id: 'p1',
    serviceId: 'astral',
    title: 'Astral',
    items: [
      { id: 'i1', serviceId: 'astral', uadpType: 'uadp:feature', data: { id: 'i1' }, receivedAt: 1 },
    ],
    viewMode: 'list',
    hints: {},
    x: 0,
    y: 0,
    width: 400,
    height: 400,
    minimized: false,
    zIndex: 1,
    ...over,
  };
}

describe('restorePanels drops work that cannot be finished', () => {
  it('forgets a refresh that was still pending when the app closed', () => {
    dataStore.restorePanels([
      panel({ refresh: { status: 'pending', startedAt: 1 }, refreshedAt: 42 }),
    ]);
    // No refresh at all rather than a failure notice: the user abandoned that
    // request by closing the app, and `refreshedAt` already answers "how old
    // is what I am reading".
    expect(dataStore.panels[0].refresh).toBeUndefined();
    expect(dataStore.panels[0].refreshedAt).toBe(42);
    dataStore.clear();
  });

  it('keeps a failure the user has not dismissed', () => {
    dataStore.restorePanels([
      panel({ refresh: { status: 'failed', startedAt: 1, reason: 'timeout' } }),
    ]);
    expect(dataStore.panels[0].refresh?.status).toBe('failed');
    dataStore.clear();
  });

  it('turns an interrupted synthesis into an error instead of eternal thinking', () => {
    dataStore.restorePanels([
      panel({
        kind: 'synthesis',
        synthesis: { action: 'summarize', markdown: 'half a ', sourceIds: [], status: 'streaming' },
      }),
    ]);
    const synth = dataStore.panels[0].synthesis;
    expect(synth?.status).toBe('error');
    expect(synth?.error).toBeTruthy();
    // Whatever had been written is kept — it is the only copy there is.
    expect(synth?.markdown).toBe('half a ');
    dataStore.clear();
  });

  it('leaves a finished panel exactly as it was', () => {
    dataStore.restorePanels([panel({ refreshedAt: 7 })]);
    expect(dataStore.panels[0].refresh).toBeUndefined();
    expect(dataStore.panels[0].items).toHaveLength(1);
    dataStore.clear();
  });
});
