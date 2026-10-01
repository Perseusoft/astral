/**
 * The guided tour, as a list of real surfaces.
 *
 * Two decisions are encoded here and both are deliberate.
 *
 * **It covers what the shell has, not a sample of it.** The surfaces are the
 * input bar and its three chips, the address pill, the chat sidebar, a rendered
 * panel and its chrome, the workspace sidebar, the cart, notifications, the
 * theme switch, settings, and where this guide lives afterwards. A tour that
 * names five of thirteen things teaches someone that the other eight do not
 * exist. What is deliberately NOT here: `components/command/CommandBar.tsx`,
 * `components/nav/NavRail.tsx`, `components/shell/PresenceStrip.tsx`,
 * `components/agent/AgentPanel.tsx` and `components/playground/DataPlayground.tsx`
 * — all five are unmounted code that nothing in `App.tsx` renders, and a tour
 * must not teach a control that is not on screen.
 *
 * **Every step anchors to an identifier, never a coordinate.** `data-tour="…"`
 * is set on the control itself, so the step follows the button when the button
 * moves — and when the button is not rendered at all, `document.querySelector`
 * returns nothing and the step is skipped rather than pointed at empty space.
 * That is the failure that actually happens in this UI, so `store/tour.test.ts`
 * holds it.
 *
 * A step whose feature is withheld reads the flag rather than being deleted:
 * `voice` is in this list exactly when `TALK_MODE_ENABLED` is true, so turning
 * the constant back on brings its step back with it and nothing else changes.
 */

import { TALK_MODE_ENABLED } from './features';
import { toggleTheme } from '../store/theme';
import { setNotifOpen } from '../store/notifications';
import { setWorkspaceOpen } from '../store/workspace';
import { cartStore } from '../store/cart';
import { t } from '../i18n';

/** A step's optional "press it and see" action. */
export interface TourDemo {
  /** i18n key for the button label. */
  labelKey: string;
  /** Perform the example. Must be visible, reversible and cheap. */
  run: () => void;
  /** Put back whatever `run` opened, when the user leaves this step. */
  undo?: () => void;
}

export interface TourStep {
  /** Stable id — used by tests, and by nothing the user sees. */
  id: string;
  /** How the target is found. Resolved fresh on every step, never cached. */
  selector: string;
  titleKey: string;
  bodyKey: string;
  demo?: TourDemo;
}

/* ────────────────────────────────────────────────────────────────────
 * Events the tour fires at surfaces that own their own open state
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Settings and the address pill keep their open state in local signals inside
 * `Topbar`, which nothing outside it can reach. Rather than lift both into
 * stores for the sake of a tour, the tour asks for them the way the rest of the
 * app asks for a query to be submitted: by dispatching an event the owning
 * component listens for. Named constants so the two ends cannot drift.
 */
/** The question the `ask` step sends on the user's behalf, in their language. */
export const TOUR_DEMO_QUERY_KEY = 'tour.ask.demo_query';

export const OPEN_URL_BAR_EVENT = 'astral:open-url-bar';
export const OPEN_SETTINGS_EVENT = 'astral:open-settings';
export const CLOSE_SETTINGS_EVENT = 'astral:close-settings';

function fire(name: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(name));
}

/* ────────────────────────────────────────────────────────────────────
 * The steps
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The catalogue, in order.
 *
 * A function rather than a constant for one reason that matters: `demo.run`
 * closes over store setters, and the voice step's presence depends on a build
 * flag. Reading it per call keeps both honest and costs nothing — it is read
 * when a tour starts and when a step changes.
 */
export function tourSteps(): TourStep[] {
  const steps: TourStep[] = [
    {
      // First, because on a first run it is already on screen: Astral's own site,
      // arrived as data. Absent when the fetch failed, and then skipped.
      id: 'panel',
      selector: '.astral-floating-panel',
      titleKey: 'tour.panel.title',
      bodyKey: 'tour.panel.body',
    },
    {
      id: 'panel-chrome',
      selector: '[data-tour="panel-header"]',
      titleKey: 'tour.panel_chrome.title',
      bodyKey: 'tour.panel_chrome.body',
    },
    {
      id: 'ask',
      selector: '[data-tour="input"]',
      titleKey: 'tour.ask.title',
      bodyKey: 'tour.ask.body',
      demo: {
        labelKey: 'tour.ask.demo',
        // The step performs its own example: this is the same event the welcome
        // dialog's suggestions and every in-panel "ask Astral" button use, so
        // what happens next is the product working, not a simulation of it.
        run: () =>
          window.dispatchEvent(
            new CustomEvent('astral:submit-query', {
              detail: { text: t(TOUR_DEMO_QUERY_KEY) },
            }),
          ),
      },
    },
    {
      id: 'mode',
      selector: '[data-tour="mode"]',
      titleKey: 'tour.mode.title',
      bodyKey: 'tour.mode.body',
    },
    {
      id: 'model',
      selector: '[data-tour="model"]',
      titleKey: 'tour.model.title',
      bodyKey: 'tour.model.body',
    },
  ];

  if (TALK_MODE_ENABLED) {
    steps.push({
      id: 'voice',
      selector: '[data-tour="mic"]',
      titleKey: 'tour.voice.title',
      bodyKey: 'tour.voice.body',
    });
  }

  steps.push(
    {
      id: 'url',
      selector: '[data-tour="url"]',
      titleKey: 'tour.url.title',
      bodyKey: 'tour.url.body',
      demo: { labelKey: 'tour.url.demo', run: () => fire(OPEN_URL_BAR_EVENT) },
    },
    {
      id: 'chat',
      selector: '[data-tour="chat"]',
      titleKey: 'tour.chat.title',
      bodyKey: 'tour.chat.body',
    },
    {
      id: 'workspace',
      selector: '[data-tour="workspace"]',
      titleKey: 'tour.workspace.title',
      bodyKey: 'tour.workspace.body',
      demo: { labelKey: 'tour.workspace.demo', run: () => setWorkspaceOpen(true) },
    },
    {
      id: 'cart',
      selector: '[data-tour="cart"]',
      titleKey: 'tour.cart.title',
      bodyKey: 'tour.cart.body',
      demo: {
        labelKey: 'tour.cart.demo',
        run: () => cartStore.setOpen(true),
        undo: () => cartStore.setOpen(false),
      },
    },
    {
      id: 'notifications',
      selector: '[data-tour="notifications"]',
      titleKey: 'tour.notifications.title',
      bodyKey: 'tour.notifications.body',
      demo: {
        labelKey: 'tour.notifications.demo',
        run: () => setNotifOpen(true),
        undo: () => setNotifOpen(false),
      },
    },
    {
      id: 'theme',
      selector: '[data-tour="theme"]',
      titleKey: 'tour.theme.title',
      bodyKey: 'tour.theme.body',
      // No undo: the point of this one is that the whole app changes, and putting
      // it back without being asked would undo the only thing the step showed.
      demo: { labelKey: 'tour.theme.demo', run: () => toggleTheme() },
    },
    {
      id: 'settings',
      selector: '[data-tour="settings"]',
      titleKey: 'tour.settings.title',
      bodyKey: 'tour.settings.body',
      demo: {
        labelKey: 'tour.settings.demo',
        run: () => fire(OPEN_SETTINGS_EVENT),
        undo: () => fire(CLOSE_SETTINGS_EVENT),
      },
    },
    {
      // Last, and the reason the tour is never a trap: it says where it lives.
      id: 'help',
      selector: '[data-tour="help"]',
      titleKey: 'tour.help.title',
      bodyKey: 'tour.help.body',
    },
  );

  return steps;
}

/** Every i18n key the tour needs, so the dictionaries can be checked against it. */
export function tourStringKeys(): string[] {
  const keys: string[] = [];
  for (const step of tourSteps()) {
    keys.push(step.titleKey, step.bodyKey);
    if (step.demo) keys.push(step.demo.labelKey);
  }
  keys.push(TOUR_DEMO_QUERY_KEY);
  return keys;
}
