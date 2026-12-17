import { createSignal } from 'solid-js';

/**
 * Where the chat sits: the sidebar, hidden behind the floating button, or the
 * bubble. Saved so a restart opens the chat the way the user left it (#209).
 *
 * Its own key, not `astral:session:*`: `clearSession()` wipes that prefix and the
 * chat position is a layout preference, not a conversation.
 */
export type ChatMode = 'sidebar' | 'bubble' | 'hidden';

export const CHAT_MODE_KEY = 'astral:chat-mode';
export const DEFAULT_CHAT_MODE: ChatMode = 'sidebar';

export function parseChatMode(raw: unknown): ChatMode {
  return raw === 'sidebar' || raw === 'bubble' || raw === 'hidden' ? raw : DEFAULT_CHAT_MODE;
}

export function readChatMode(storage: Pick<Storage, 'getItem'> | undefined): ChatMode {
  try {
    return parseChatMode(storage?.getItem(CHAT_MODE_KEY));
  } catch {
    return DEFAULT_CHAT_MODE;
  }
}

export function writeChatMode(storage: Pick<Storage, 'setItem'> | undefined, mode: ChatMode): void {
  try {
    storage?.setItem(CHAT_MODE_KEY, mode);
  } catch {
    /* storage refuses writes: the mode simply is not remembered */
  }
}

const ls = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

// Starts at the default; `restoreChatMode` reads the stored value once the
// startup setting has been consulted ("start fresh" must not restore it).
const [chatMode, setChatModeSignal] = createSignal<ChatMode>(DEFAULT_CHAT_MODE);

export function setChatMode(mode: ChatMode): void {
  setChatModeSignal(mode);
  writeChatMode(ls(), mode);
}

/** Puts back the saved mode. Call once at startup, and only when continuing. */
export function restoreChatMode(): void {
  setChatModeSignal(readChatMode(ls()));
}

export { chatMode };
