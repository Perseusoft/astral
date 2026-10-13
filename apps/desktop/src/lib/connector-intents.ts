/**
 * How the Conectores menu asks the rest of the app to do things.
 *
 * ## Why events and a signal rather than imports
 *
 * Two of the four connector families already have a screen that owns them, and
 * that screen owns its open state locally:
 *
 *  • The settings sheet's `settingsOpen` / `settingsTab` are `createSignal`s
 *    inside `Topbar`, reachable from nothing outside it.
 *  • `ByokSettings` keeps its own `selected` provider.
 *
 * `lib/tour-steps.ts` hit this first and settled it: rather than lift local
 * state into stores for the sake of one more caller, the caller *asks* by
 * dispatching an event the owning component listens for, with the names kept in
 * one module so the two ends cannot drift. This is the same pattern with the
 * same justification, and the tour is the precedent — not a new mechanism.
 *
 * The one piece that cannot be an event payload is the provider to focus:
 * `ByokSettings` mounts *after* the sheet opens, so an event fired at open time
 * arrives before anything is listening. A signal is read on mount instead,
 * which is the only ordering that works.
 */

import { createSignal } from 'solid-js';
import type { ByokProvider } from './commands';

/** Raise the Conectores menu. Dispatched by the topbar pill and the shortcut. */
export const OPEN_CONNECTORS_EVENT = 'astral:open-connectors';

/**
 * The BYOK provider the settings panel should open on, if any.
 *
 * Set just before the settings sheet is asked to open; read by `ByokSettings`
 * when it mounts, and cleared as it is read so that the *next* unrelated visit
 * to Settings → Keys does not reopen on a provider the user picked in a menu
 * they have since forgotten about.
 */
const [focusedByokProvider, setFocusedByokProvider] = createSignal<ByokProvider | null>(null);

export { focusedByokProvider };

export function focusByokProvider(id: ByokProvider): void {
  setFocusedByokProvider(id);
}

/**
 * Read the pending focus and forget it.
 *
 * One call site (`ByokSettings`), and it must consume rather than peek — see
 * the signal's own note on why a stale focus is worse than none.
 */
export function takeByokFocus(): ByokProvider | null {
  const pending = focusedByokProvider();
  if (pending !== null) setFocusedByokProvider(null);
  return pending;
}

/** Test seam. */
export function resetByokFocus(): void {
  setFocusedByokProvider(null);
}

/**
 * The spelling of `OPEN_SETTINGS_EVENT`'s payload, which did not have one.
 *
 * `Topbar` opened the sheet on whichever tab was last shown, which was right
 * while the only caller was the tour (it wanted the sheet, not a tab). A BYOK
 * row in the Conectores menu wants the Keys tab specifically, and landing on
 * General instead is the kind of "the button worked but did nothing you asked
 * for" that this menu exists to remove.
 */
export interface OpenSettingsDetail {
  tab?: 'general' | 'keys';
}

/** Ask the topbar to open Settings, optionally on a named tab. */
export function openSettingsTab(event: string, tab: OpenSettingsDetail['tab']): void {
  window.dispatchEvent(new CustomEvent(event, { detail: tab ? { tab } : {} }));
}
