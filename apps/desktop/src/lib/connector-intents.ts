/**
 * How the ⌘J menu asks the rest of the app to do things.
 *
 * ## Why events and a signal rather than imports
 *
 * The screens this menu needs to reach own their open state locally:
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

/** Raise the streaming menu. Dispatched by the topbar pill and the shortcut. */
export const OPEN_CONNECTORS_EVENT = 'astral:open-connectors';

/**
 * The BYOK provider the settings panel should open on, if any.
 *
 * Set just before the settings sheet is asked to open; read by `ByokSettings`
 * when it mounts, and cleared as it is read so that the *next* unrelated visit
 * to Settings → Keys does not reopen on a provider the user picked in a menu
 * they have since forgotten about.
 *
 * Nothing sets it today. The BYOK family left the ⌘J menu — its copy of the
 * provider table fired one `byokLlmHasKey` per provider on every open, which
 * was ten macOS keychain prompts for pressing a shortcut — and BYOK lives only
 * in Settings → Keys now, which needs no deep link to reach itself. So
 * `takeByokFocus` returns `null` on every call and `ByokSettings` falls through
 * to its own default. The seam is kept, rather than deleted, because it is the
 * shape any future deep link into a provider has to take: an event cannot carry
 * it, for the mount-ordering reason above.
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
 * The settings sheet's tabs — one list, three readers.
 *
 * `Topbar` draws them, `isSettingsTab` validates an incoming event against
 * them, and `settings-tabs.test.ts` asserts both ends agree. It is one array
 * because the alternative was just demonstrated: the sheet's tab bar held a
 * hand-written `[general, keys]` literal *and* the open-event handler held a
 * hand-written `tab === 'general' || tab === 'keys'`, so adding a third tab
 * meant remembering two unrelated lines, and forgetting the second one would
 * have silently ignored every request to open on it.
 *
 * Order is the order the tab bar shows them in. Services sits between the two
 * because it is a reading surface, while both of its neighbours change
 * something.
 */
export const SETTINGS_TABS = [
  { id: 'general' as const, labelKey: 'settings.tab.general' },
  { id: 'services' as const, labelKey: 'settings.tab.services' },
  // Local app plugins (docs/Astral_Plugins.md §7): also a list of things on
  // this machine Astral talks to, so it sits beside Services.
  { id: 'plugins' as const, labelKey: 'settings.tab.plugins' },
  { id: 'keys' as const, labelKey: 'settings.tab.keys' },
  // Saved logins (#103): secrets that stay on this machine, so it sits beside
  // the provider keys.
  { id: 'passwords' as const, labelKey: 'settings.tab.passwords' },
  // Last: it is for developers, and the one tab whose switch hands a page to
  // someone else.
  { id: 'developer' as const, labelKey: 'settings.tab.developer' },
];

export type SettingsTab = (typeof SETTINGS_TABS)[number]['id'];

/** Whether an untrusted value from an event payload names a real tab. */
export function isSettingsTab(value: unknown): value is SettingsTab {
  return SETTINGS_TABS.some((tab) => tab.id === value);
}

/**
 * The spelling of `OPEN_SETTINGS_EVENT`'s payload, which did not have one.
 *
 * `Topbar` opened the sheet on whichever tab was last shown, which was right
 * while the only caller was the tour (it wanted the sheet, not a tab). A caller
 * that wants one tab specifically — Settings → Services, reached from the note
 * in the ⌘J menu — landing on General instead is the kind of "the button worked
 * but did nothing you asked for" that menu exists to remove.
 */
export interface OpenSettingsDetail {
  tab?: SettingsTab;
}

/** Ask the topbar to open Settings, optionally on a named tab. */
export function openSettingsTab(event: string, tab: OpenSettingsDetail['tab']): void {
  window.dispatchEvent(new CustomEvent(event, { detail: tab ? { tab } : {} }));
}
