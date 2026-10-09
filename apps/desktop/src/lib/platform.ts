export const isTauri = (): boolean =>
  !!(window as any).__TAURI_INTERNALS__ || !!(window as any).__TAURI__;

/**
 * Whether this is a Mac, for the purpose of naming keys in the UI.
 *
 * Only ever used to write a modifier's name into a hint. A shortcut hint that
 * says "Alt-click" on a Mac is a hint the reader cannot follow — the key under
 * their thumb is labelled Option — and one that says "⌘" on Windows is worse,
 * because it names a key that is not on the keyboard at all.
 */
export const isMac = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = `${navigator.userAgent} ${(navigator as any).platform ?? ''}`.toLowerCase();
  return /mac/.test(ua) && !/iphone|ipad|ipod|android/.test(ua);
};

/** The Alt-family key, as this machine's keyboard labels it. */
export const altKeyLabel = (): string => (isMac() ? 'Option' : 'Alt');

/** The Cmd/Ctrl-family key, as this machine's keyboard labels it. */
export const cmdKeyLabel = (): string => (isMac() ? '⌘' : 'Ctrl');
