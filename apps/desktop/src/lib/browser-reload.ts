/**
 * Reload shortcuts (#169): the pure parts. The store (`store/browser-reload.ts`)
 * owns the Tauri listeners; the tab window (`tabwin/TabwinApp.tsx`) reuses
 * `reloadActionForKey` and `isReloadAction`.
 */

export type ReloadAction = 'reload' | 'hard';

export function isReloadAction(v: unknown): v is ReloadAction {
  return v === 'reload' || v === 'hard';
}

/**
 * The reload a key press asks for: Cmd/Ctrl+R and F5 reload; Shift+Cmd/Ctrl+R,
 * Ctrl+F5 and Shift+F5 reload without the cache. Null for anything else.
 */
export function reloadActionForKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): ReloadAction | null {
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === 'r') {
    if (!(e.metaKey || e.ctrlKey)) return null;
    return e.shiftKey ? 'hard' : 'reload';
  }
  if (key === 'f5') {
    if (e.metaKey) return null;
    return e.ctrlKey || e.shiftKey ? 'hard' : 'reload';
  }
  return null;
}

export type ReloadTarget = { kind: 'panel'; id: string } | { kind: 'tabwin' } | { kind: 'none' };

/**
 * Where a reload shortcut lands. A tab window that has the focus wins (its
 * chrome acts on its own tab); else the browser panel the user last used,
 * else the frontmost one; with no visible browser panel, nothing. Never the
 * Astral UI itself.
 */
export function resolveReloadTarget(
  inTabwin: boolean,
  lastUsedId: string | null,
  frontmostId: string | null,
): ReloadTarget {
  if (inTabwin) return { kind: 'tabwin' };
  const id = lastUsedId ?? frontmostId;
  return id ? { kind: 'panel', id } : { kind: 'none' };
}
