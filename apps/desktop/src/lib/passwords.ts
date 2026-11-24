/**
 * Local password manager (#103): typed IPC wrappers and pure helpers.
 *
 * No command ever returns a password. The only place TypeScript handles one is
 * the add and change-password forms, which hand it to Rust once and clear it.
 * Rust rejects with a string prefixed `passwords: `.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

/** A saved login. Times are ms since the epoch. */
export interface PasswordEntry {
  id: string;
  origin: string;
  username: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
}

export interface PasswordTabState {
  /** The engine can capture and fill on this platform. */
  supported: boolean;
  /** This tab may use the manager (not ephemeral, chat or agent tabs). */
  eligible: boolean;
  reason: string | null;
  origin: string | null;
  hasPasswordField: boolean;
  entries: PasswordEntry[];
}

export type PendingAction = 'save' | 'never' | 'dismiss';

export interface OfferSavePayload {
  tabId: string;
  origin: string;
  username: string;
  isUpdate: boolean;
  /** One-time id; the answer must quote it, and Rust refuses a stale one. */
  offerId: string;
}

export interface AvailablePayload {
  tabId: string;
  origin: string;
  count: number;
}

export interface ChangedPayload {
  tabId: string;
}

/**
 * `passwords:suggest` (#116): Rust saw the user focus a login field of a tab
 * with saved logins (`show`), or the field lost focus, Escape or typing closed
 * it, or ArrowDown moved the keyboard into the list. Never carries a password.
 */
export type SuggestPayload =
  | { kind: 'show'; tabId: string; suggestionId: string; origin: string; entries: PasswordEntry[] }
  | { kind: 'blur' | 'dismiss' | 'down'; tabId: string };

export const SUGGEST_EVENT = 'passwords:suggest';
export const OFFER_SAVE_EVENT = 'passwords:offer-save';
export const CHANGED_EVENT = 'passwords:changed';
export const AVAILABLE_EVENT = 'passwords:available';

export const passwordsList = (origin?: string) =>
  invoke<PasswordEntry[]>('passwords_list', origin === undefined ? {} : { origin });

export const passwordsAdd = (origin: string, username: string, password: string) =>
  invoke<PasswordEntry>('passwords_add', { origin, username, password });

export const passwordsUpdate = (id: string, change: { username?: string; password?: string }) =>
  invoke<PasswordEntry>('passwords_update', { id, ...change });

export const passwordsDelete = (id: string) => invoke<void>('passwords_delete', { id });

export const passwordsTabState = (tabId: string) =>
  invoke<PasswordTabState>('passwords_tab_state', { tabId });

export const passwordsSaveFromTab = (tabId: string) =>
  invoke<PasswordEntry>('passwords_save_from_tab', { tabId });

export const passwordsFillTab = (tabId: string, id: string) =>
  invoke<void>('passwords_fill_tab', { tabId, id });

export const passwordsPendingResolve = (tabId: string, action: PendingAction, offerId: string) =>
  invoke<PasswordEntry | null>('passwords_pending_resolve', { tabId, action, offerId });

/** Can browser tabs capture and fill on this platform (the settings list works everywhere). */
export const passwordsSupported = () => invoke<boolean>('passwords_supported');

export const passwordsNeverList = () => invoke<string[]>('passwords_never_list');

export const passwordsNeverRemove = (origin: string) => invoke<void>('passwords_never_remove', { origin });

/** Are login suggestions on focus on (default true)? */
export const passwordsSuggestGet = () => invoke<boolean>('passwords_suggest_get');

export const passwordsSuggestSet = (enabled: boolean) => invoke<void>('passwords_suggest_set', { enabled });

/** Fill a login picked from the suggestion list. Rust refuses a pick from a list that is no longer shown. */
export const passwordsSuggestPick = (tabId: string, suggestionId: string, id: string) =>
  invoke<void>('passwords_suggest_pick', { tabId, suggestionId, id });

/** The list was closed; `refocus` gives the keyboard back to the page. */
export const passwordsSuggestClose = (tabId: string, suggestionId: string, refocus: boolean) =>
  invoke<void>('passwords_suggest_close', { tabId, suggestionId, refocus });

export const onSuggest = (handler: (payload: SuggestPayload) => void): Promise<UnlistenFn> =>
  listen<SuggestPayload>(SUGGEST_EVENT, (e) => handler(e.payload));

export const onOfferSave = (handler: (payload: OfferSavePayload) => void): Promise<UnlistenFn> =>
  listen<OfferSavePayload>(OFFER_SAVE_EVENT, (e) => handler(e.payload));

export const onChanged = (handler: (payload: ChangedPayload) => void): Promise<UnlistenFn> =>
  listen<ChangedPayload>(CHANGED_EVENT, (e) => handler(e.payload));

export const onAvailable = (handler: (payload: AvailablePayload) => void): Promise<UnlistenFn> =>
  listen<AvailablePayload>(AVAILABLE_EVENT, (e) => handler(e.payload));

const PREFIX = 'passwords: ';

/** The text of a rejection without Rust's `passwords: ` prefix. */
export function passwordsErrorMessage(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  return text.startsWith(PREFIX) ? text.slice(PREFIX.length) : text;
}

/**
 * Whether the key button shows for a tab: supported and eligible (Rust says a
 * site it does not serve is not eligible). It does not wait for a password
 * field: a single-page app draws its login form after the page loaded, so the
 * key re-reads the page when it is clicked.
 */
export function shouldShowKey(state: PasswordTabState | null): boolean {
  return !!state && state.supported && state.eligible;
}

/** `https://example.com:8443` -> `example.com:8443`; anything unparsable comes back as is. */
export function displayOrigin(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

/** The origin of a page URL, or `null` when it has none. */
export function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const o = new URL(url).origin;
    return o === 'null' ? null : o;
  } catch {
    return null;
  }
}

export interface PasswordGroup {
  origin: string;
  entries: PasswordEntry[];
}

/** Case-insensitive match on site or username; an empty query keeps everything. */
export function filterEntries(entries: readonly PasswordEntry[], query: string): PasswordEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter((e) => e.origin.toLowerCase().includes(q) || e.username.toLowerCase().includes(q));
}

/** Entries grouped by site (sites and usernames alphabetical). */
export function groupByOrigin(entries: readonly PasswordEntry[]): PasswordGroup[] {
  const map = new Map<string, PasswordEntry[]>();
  for (const e of entries) {
    const list = map.get(e.origin);
    if (list) list.push(e);
    else map.set(e.origin, [e]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => displayOrigin(a).localeCompare(displayOrigin(b)))
    .map(([origin, list]) => ({
      origin,
      entries: list.sort((a, b) => a.username.localeCompare(b.username)),
    }));
}
