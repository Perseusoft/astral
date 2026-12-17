/**
 * Private browsing (#213) — the pure half.
 *
 * "Private" is the ephemeral profile (`TabProfile` `{ kind: 'ephemeral' }`): a
 * fresh, non-persistent cookie jar per tab that Rust drops when the tab closes.
 * This module is only the vocabulary the UI shares: what counts as a private
 * panel, the ⌘⇧N / Ctrl+Shift+N shortcut, and whether the first-use hint was
 * dismissed. Nothing here touches a page or a URL.
 */

import type { TabProfile } from './commands';

/** The profile a "New private window" opens on. */
export const PRIVATE_PROFILE: TabProfile = { kind: 'ephemeral' };

/** Is this a private (ephemeral) profile? */
export function isPrivateProfile(p: TabProfile | null | undefined): boolean {
  return p?.kind === 'ephemeral';
}

/**
 * ⌘⇧N on macOS, Ctrl+Shift+N elsewhere. Matches on the physical key too, since
 * Shift changes `key` to `N` and some layouts change it further. Alt is left
 * out so AltGr combinations on European layouts never trigger it.
 */
export function isPrivateShortcut(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  if (!e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey)) return false;
  return e.key.toLowerCase() === 'n' || e.code === 'KeyN';
}

const HINT_KEY = 'astral:private-hint-dismissed';

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Has the user dismissed the "what private keeps" hint? A UI preference, not browsing data. */
export function privateHintDismissed(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissPrivateHint(storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(HINT_KEY, '1');
  } catch {
    /* A full quota: the hint just comes back next time. */
  }
}
