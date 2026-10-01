import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TOUR_SEEN_KEY,
  countPresent,
  createTourStore,
  nextPresent,
  positionOf,
  prevPresent,
  tourSeen,
} from './tour';
import { tourSteps, tourStringKeys } from '../lib/tour-steps';
import { TALK_MODE_ENABLED } from '../lib/features';
import en from '../i18n/en';
import es from '../i18n/es';
import type { TourStep } from '../lib/tour-steps';

/**
 * The tour's failure mode is not "it crashes" — it is "it points at nothing".
 *
 * This shell's controls move between rows, chips appear and disappear with a
 * selection, the mic is withheld by a build flag, and a panel only exists if a
 * fetch succeeded. Every one of those makes a step's target absent, and the
 * absence is invisible: a spotlight on a 0×0 box is a spotlight on the top-left
 * corner of the screen with a bubble next to it, and no exception is thrown.
 *
 * So the sequencing is pure and it is tested here with a presence check that
 * lies on demand. What is asserted is not that skipping happens but that it
 * cannot strand anybody: never a stop on an absent step, never a dead Next, and
 * the end of the list ends the tour instead of parking on it.
 */

const steps = (ids: string[]): TourStep[] =>
  ids.map((id) => ({
    id,
    selector: `[data-tour="${id}"]`,
    titleKey: `tour.${id}.title`,
    bodyKey: `tour.${id}.body`,
  }));

/** A presence check that only admits the ids given. */
const only = (...present: string[]) => (step: TourStep) => present.includes(step.id);

function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  });
  return data;
}

beforeEach(() => { stubStorage(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('finding the next step that is actually there', () => {
  const list = steps(['a', 'b', 'c', 'd']);

  it('returns the index itself when that step is present', () => {
    expect(nextPresent(list, 1, only('a', 'b', 'c', 'd'))).toBe(1);
  });

  it('jumps over an absent step', () => {
    expect(nextPresent(list, 1, only('a', 'c'))).toBe(2);
  });

  it('jumps over a run of absent steps', () => {
    expect(nextPresent(list, 1, only('a', 'd'))).toBe(3);
  });

  it('returns null when nothing is left — which is how the tour ends', () => {
    expect(nextPresent(list, 1, only('a'))).toBeNull();
  });

  it('returns null for a list where nothing at all is present', () => {
    expect(nextPresent(list, 0, only())).toBeNull();
  });

  it('walks backwards over absent steps too', () => {
    expect(prevPresent(list, 2, only('a', 'd'))).toBe(0);
    expect(prevPresent(list, 2, only('d'))).toBeNull();
  });
});

describe('counting what the user will actually be shown', () => {
  const list = steps(['a', 'b', 'c', 'd']);

  it('counts only present steps, so "3 of 12" is never a lie', () => {
    expect(countPresent(list, only('a', 'c'))).toBe(2);
  });

  it('numbers a step by its position among the present ones', () => {
    // 'c' is index 2 of four, but the second of the two that exist.
    expect(positionOf(list, 2, only('a', 'c'))).toBe(2);
  });

  it('gives an absent step no position at all', () => {
    expect(positionOf(list, 1, only('a', 'c'))).toBe(0);
  });
});

describe('the running tour', () => {
  it('starts on the first present step, not on the first step', () => {
    const store = createTourStore(only('ask', 'help'));
    store.start();
    expect(store.step?.id).toBe('ask');
  });

  it('never stops on a step whose target is missing', () => {
    const present = ['panel', 'settings', 'help'];
    const store = createTourStore(only(...present));
    store.start();
    const seen: string[] = [];
    for (let guard = 0; store.active && guard < 50; guard++) {
      seen.push(store.step!.id);
      store.next();
    }
    expect(seen).toEqual(present);
  });

  it('ends itself when the steps run out instead of parking on the last one', () => {
    const store = createTourStore(only('help'));
    store.start();
    expect(store.active).toBe(true);
    store.next();
    expect(store.active).toBe(false);
    expect(store.step).toBeNull();
  });

  it('shows nothing, and does not hang, when no target at all is on screen', () => {
    const store = createTourStore(only());
    store.start();
    expect(store.active).toBe(false);
    // And it is marked seen: a tour that cannot run must not queue up behind
    // the user on every launch forever.
    expect(tourSeen()).toBe(true);
  });

  it('offers Back only once there is a present step behind', () => {
    const store = createTourStore(only('ask', 'help'));
    store.start();
    expect(store.hasBack).toBe(false);
    store.next();
    expect(store.step?.id).toBe('help');
    expect(store.hasBack).toBe(true);
    store.back();
    expect(store.step?.id).toBe('ask');
  });

  it('does not leave the tour when Back is pressed on the first step', () => {
    const store = createTourStore(only('ask', 'help'));
    store.start();
    store.back();
    expect(store.active).toBe(true);
    expect(store.step?.id).toBe('ask');
  });

  it('reports its position against the present steps only', () => {
    const store = createTourStore(only('panel', 'help'));
    store.start();
    expect(store.position).toBe(1);
    expect(store.total).toBe(2);
    store.next();
    expect(store.position).toBe(2);
  });
});

describe('shown once, on purpose', () => {
  it('is not seen before it has been offered', () => {
    expect(tourSeen()).toBe(false);
  });

  it('marks itself seen the moment it is offered, whatever happens next', () => {
    const data = stubStorage();
    const store = createTourStore(only('help'));
    store.start({ offered: true });
    expect(data.get(TOUR_SEEN_KEY)).toBe('1');
  });

  it('marks itself seen when it is skipped', () => {
    const data = stubStorage();
    const store = createTourStore(only('ask', 'help'));
    store.start();
    store.stop();
    expect(data.get(TOUR_SEEN_KEY)).toBe('1');
  });

  it('marks itself seen when it is walked to the end', () => {
    const data = stubStorage();
    const store = createTourStore(only('help'));
    store.start();
    store.next();
    expect(data.get(TOUR_SEEN_KEY)).toBe('1');
  });

  it('can still be started by hand afterwards — the flag gates the offer, not the tour', () => {
    stubStorage({ [TOUR_SEEN_KEY]: '1' });
    const store = createTourStore(only('ask'));
    store.start();
    expect(store.active).toBe(true);
  });

  it('counts as seen when there is no storage to remember it in', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => {},
    });
    // A tour that cannot be remembered must not be offered on every launch.
    expect(tourSeen()).toBe(true);
  });
});

describe('a step puts back what it opened', () => {
  /** A fixture whose first step opens something and is expected to close it. */
  function fixture() {
    let open = false;
    const list: TourStep[] = [
      {
        id: 'opener',
        selector: '[data-tour="opener"]',
        titleKey: 'tour.notifications.title',
        bodyKey: 'tour.notifications.body',
        demo: {
          labelKey: 'tour.notifications.demo',
          run: () => { open = true; },
          undo: () => { open = false; },
        },
      },
      ...steps(['after']),
    ];
    return { list, isOpen: () => open };
  }

  it('closes it on the way to the next step', () => {
    const { list, isOpen } = fixture();
    const store = createTourStore(() => true, () => list);
    store.start();
    store.runDemo();
    expect(isOpen()).toBe(true);
    store.next();
    expect(isOpen()).toBe(false);
  });

  it('closes it on the way back, too', () => {
    const { list, isOpen } = fixture();
    const store = createTourStore(() => true, () => list);
    store.start();
    store.next();
    store.back();
    store.runDemo();
    expect(isOpen()).toBe(true);
    store.next();
    expect(isOpen()).toBe(false);
  });

  it('closes it when the tour is abandoned mid-step', () => {
    const { list, isOpen } = fixture();
    const store = createTourStore(() => true, () => list);
    store.start();
    store.runDemo();
    store.stop();
    // Escape must not leave the notifications panel, the cart or the settings
    // sheet open behind a tour that is no longer on screen to explain them.
    expect(isOpen()).toBe(false);
  });
});

describe('the catalogue', () => {
  it('has a unique id per step', () => {
    const ids = tourSteps().map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('anchors every step to a selector, never to a coordinate', () => {
    for (const step of tourSteps()) {
      expect(step.selector, `${step.id} has no selector`).toMatch(/^[.[]/);
    }
  });

  it('has every string in both dictionaries', () => {
    for (const key of tourStringKeys()) {
      expect(en[key], `missing from en.ts: ${key}`).toBeTruthy();
      expect(es[key], `missing from es.ts: ${key}`).toBeTruthy();
    }
  });

  it('covers the surfaces the shell actually has', () => {
    const ids = tourSteps().map((s) => s.id);
    // Not an exhaustive list of the app — an assertion that the tour did not
    // quietly shrink back to naming four things. Each of these is a control a
    // first-time user has no way of discovering on their own.
    for (const id of [
      'panel',
      'panel-chrome',
      'ask',
      'mode',
      'model',
      'url',
      'chat',
      'workspace',
      'cart',
      'notifications',
      'theme',
      'settings',
      'help',
    ]) {
      expect(ids, `the tour no longer covers "${id}"`).toContain(id);
    }
  });

  it('never teaches a control the build does not ship', () => {
    const ids = tourSteps().map((s) => s.id);
    // The mic step reads TALK_MODE_ENABLED rather than hardcoding its absence,
    // so flipping the constant brings the step back and nothing else changes.
    expect(ids.includes('voice')).toBe(TALK_MODE_ENABLED);
  });

  it('does not teach unmounted code', () => {
    // CommandBar, NavRail, PresenceStrip, AgentPanel and DataPlayground all
    // exist as files and are rendered by nothing. A tour step for one of them
    // would point at empty space forever.
    const selectors = tourSteps().map((s) => s.selector);
    for (const dead of ['command', 'nav-rail', 'presence', 'agent-panel', 'playground']) {
      expect(selectors.some((s) => s.includes(dead))).toBe(false);
    }
  });
});
