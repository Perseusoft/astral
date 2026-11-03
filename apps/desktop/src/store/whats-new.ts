import { createSignal } from 'solid-js';
import {
  whatsNewDismiss,
  whatsNewGetEnabled,
  whatsNewList,
  whatsNewPending,
  whatsNewSetEnabled,
  type WhatsNew,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

/**
 * "What changed since the version I was running?" — the release notes dialog.
 *
 * ## Two ways in, one dialog
 *
 *  - **pending**: right after an update, Rust has notes the user has not seen.
 *    Asked once per launch (`startWhatsNewWatch`), held in `pending` until the
 *    shell is ready to show it (see `WhatsNewDialog`'s `suppressed`), and
 *    closing it — any way: the button, Escape, the backdrop — marks the version
 *    seen.
 *  - **browse**: the user pressed "See what's new" in Settings. The latest
 *    releases, no side effects. Closing it marks nothing.
 *
 * ## Never in the way of startup
 *
 * Every command here may not exist (an older backend, the playground, a
 * browser build). A failure is swallowed and the dialog simply does not
 * appear: release notes are the last thing that should stop the app opening.
 */

export type WhatsNewMode = 'pending' | 'browse';

export interface WhatsNewView {
  mode: WhatsNewMode;
  data: WhatsNew;
}

/**
 * How long after launch the pending check runs. Short: it is a local read, and
 * the dialog is gated separately on onboarding being out of the way.
 */
export const WHATS_NEW_STARTUP_DELAY_MS = 1500;

/** How many releases "See what's new" shows. */
export const WHATS_NEW_BROWSE_LIMIT = 5;

const [pending, setPending] = createSignal<WhatsNew | null>(null);
const [browse, setBrowse] = createSignal<WhatsNew | null>(null);
/** `null` until known — or forever, when the backend has no such command. */
const [enabled, setEnabledSignal] = createSignal<boolean | null>(null);

export { pending as whatsNewPendingNotes, enabled as whatsNewEnabled };

function hasEntries(w: WhatsNew | null | undefined): w is WhatsNew {
  return !!w && Array.isArray(w.entries) && w.entries.length > 0;
}

/**
 * What the dialog should show, given whether the shell is busy with something
 * that must come first (welcome, tour). A browse request was asked for just now
 * and is never held back; pending notes wait their turn.
 */
export function whatsNewView(suppressed: boolean): WhatsNewView | null {
  const b = browse();
  if (b) return { mode: 'browse', data: b };
  const p = pending();
  if (p && !suppressed) return { mode: 'pending', data: p };
  return null;
}

/** Ask Rust for unseen notes. Never throws. */
export async function loadPendingWhatsNew(): Promise<WhatsNew | null> {
  try {
    const next = await whatsNewPending();
    const usable = hasEntries(next) ? next : null;
    setPending(usable);
    return usable;
  } catch (err: unknown) {
    if (import.meta.env?.DEV) console.warn('[whats-new] pending unavailable:', err);
    return null;
  }
}

/** Open the dialog on the latest releases (Settings). Resolves false if there is nothing to show. */
export async function openReleaseNotes(limit: number = WHATS_NEW_BROWSE_LIMIT): Promise<boolean> {
  try {
    const list = await whatsNewList(limit);
    if (!hasEntries(list)) return false;
    setBrowse(list);
    return true;
  } catch (err: unknown) {
    if (import.meta.env?.DEV) console.warn('[whats-new] list unavailable:', err);
    return false;
  }
}

/**
 * Close whatever is showing.
 *
 * Browse is checked first because it is drawn first (`whatsNewView`): closing
 * it must not mark the pending notes underneath as read.
 */
export function closeWhatsNew(): void {
  if (browse()) {
    setBrowse(null);
    return;
  }
  if (!pending()) return;
  setPending(null);
  whatsNewDismiss().catch((err: unknown) => {
    if (import.meta.env?.DEV) console.warn('[whats-new] dismiss failed:', err);
  });
}

/** Read the "show on update" preference. Leaves it `null` when the command is missing. */
export async function loadWhatsNewEnabled(): Promise<boolean | null> {
  try {
    const value = await whatsNewGetEnabled();
    setEnabledSignal(value);
    return value;
  } catch {
    return null;
  }
}

/**
 * Write the "show on update" preference. Optimistic; rolled back if Rust
 * refuses, so the switch never shows a state that was not saved.
 */
export async function setWhatsNewEnabled(value: boolean): Promise<void> {
  const before = enabled();
  setEnabledSignal(value);
  try {
    await whatsNewSetEnabled(value);
  } catch (err: unknown) {
    setEnabledSignal(before);
    if (import.meta.env?.DEV) console.warn('[whats-new] set_enabled failed:', err);
  }
}

/**
 * The one automatic behaviour: a pending check shortly after launch. Returns a
 * teardown. A no-op outside a Tauri host.
 */
export function startWhatsNewWatch(): () => void {
  if (!isTauri()) return () => {};
  const timer = setTimeout(() => {
    void loadPendingWhatsNew();
  }, WHATS_NEW_STARTUP_DELAY_MS);
  return () => clearTimeout(timer);
}

/** Test seam. */
export function resetWhatsNewStore(): void {
  setPending(null);
  setBrowse(null);
  setEnabledSignal(null);
}
