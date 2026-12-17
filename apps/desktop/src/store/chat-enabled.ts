import { createSignal } from 'solid-js';
import { FIRST_RUN_KEY } from './first-run';
import { BYOK_PROVIDERS } from '../lib/byok-providers';
import type { ByokProvider } from '../lib/commands';

/**
 * Whether the agentic chat exists at all (#209).
 *
 * Off for a new install: there is no sidebar, no floating button, and nothing
 * that opens one. It turns on by itself when the user saves a BYOK key, and by
 * hand in Settings (to use the free gateway).
 *
 * Existing users keep the chat. A user is "existing" when there is persisted chat
 * history, the first-run marker is set, or a BYOK key is saved. The first two are
 * read at once; the keychain is asked once, asynchronously, by `adoptExistingByok`.
 *
 * The derived answer is WRITTEN on first read. Without that, a new user would
 * flip to "existing" on their second launch, because the first launch sets the
 * first-run marker.
 */
export const CHAT_ENABLED_KEY = 'astral:chat-enabled';
/** Set once the keychain has been checked for keys saved before this setting existed. */
export const BYOK_CHECKED_KEY = 'astral:chat-enabled:byok-checked';
export const CHAT_HISTORY_KEY = 'astral:session:chat';
export const WORKSPACE_KEY = 'astral:session:workspace';

type Reader = Pick<Storage, 'getItem'> | undefined;
type Writer = Pick<Storage, 'getItem' | 'setItem'> | undefined;

function get(storage: Reader, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function set(storage: Writer, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    /* noop */
  }
}

/** Pure rule: an explicit stored choice wins; otherwise existing users get the chat. */
export function resolveChatEnabled(input: {
  stored: string | null;
  hasChatHistory: boolean;
  firstRunDone: boolean;
  hasWorkspace?: boolean;
}): boolean {
  if (input.stored === 'on') return true;
  if (input.stored === 'off') return false;
  return input.hasChatHistory || input.firstRunDone || !!input.hasWorkspace;
}

/** A saved workspace with at least one panel: someone used this install before. */
export function hasSavedWorkspace(storage: Reader): boolean {
  const raw = get(storage, WORKSPACE_KEY);
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { data?: { panels?: unknown } };
    return Array.isArray(v?.data?.panels) && v.data.panels.length > 0;
  } catch {
    return false;
  }
}

/** Reads the setting, deriving (and saving) it the first time. */
export function readChatEnabled(storage: Writer): boolean {
  const stored = get(storage, CHAT_ENABLED_KEY);
  const value = resolveChatEnabled({
    stored,
    hasChatHistory: get(storage, CHAT_HISTORY_KEY) !== null,
    firstRunDone: get(storage, FIRST_RUN_KEY) === '1',
    hasWorkspace: hasSavedWorkspace(storage),
  });
  if (stored !== 'on' && stored !== 'off') set(storage, CHAT_ENABLED_KEY, value ? 'on' : 'off');
  return value;
}

const ls = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

const [chatEnabled, setChatEnabledSignal] = createSignal<boolean>(readChatEnabled(ls()));

/** Called with `false` after the chat is turned off: Browse mode and its notice go with it. */
let onChatOff: (() => void) | null = null;
export function registerChatOffHandler(fn: () => void): void {
  onChatOff = fn;
}

export function setChatEnabled(on: boolean): void {
  setChatEnabledSignal(on);
  set(ls(), CHAT_ENABLED_KEY, on ? 'on' : 'off');
  if (!on) onChatOff?.();
}

/** A BYOK key was just saved: the chat is how the user talks to that model. */
export function enableChatForByok(): void {
  if (!chatEnabled()) setChatEnabled(true);
}

/**
 * One-time migration: a user who saved a BYOK key before this setting existed
 * keeps the chat. Resolves true when it found a key (the caller turns the chat
 * on). Runs once (the marker), so it can never override a later "off". A
 * keychain that cannot be read leaves the marker unset: next launch.
 */
export async function adoptExistingByok(
  hasKey: (provider: ByokProvider) => Promise<boolean>,
  storage: Writer = ls(),
  providers: readonly ByokProvider[] = BYOK_PROVIDERS.map((p) => p.id),
): Promise<boolean> {
  if (get(storage, BYOK_CHECKED_KEY) === '1') return false;
  try {
    const found = await Promise.all(providers.map((p) => hasKey(p)));
    set(storage, BYOK_CHECKED_KEY, '1');
    return found.some(Boolean);
  } catch {
    /* not a Tauri host, or the keychain refused: try again next launch */
    return false;
  }
}

export { chatEnabled };
