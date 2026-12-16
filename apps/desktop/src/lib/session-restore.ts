/**
 * What the saved workspace holds and what a launch does with it (#209).
 *
 * Pure: `App.tsx` feeds it the stores' values and applies the result. Kept apart
 * so the three rules that make "continue where I left off" exact can be tested
 * without a DOM:
 *
 *  1. Tab ORDER is the order of the saved array; the ACTIVE tab is written down
 *     by id (the visible panel with the highest `zIndex`), not inferred later.
 *  2. A browser tab is saved at the URL it is on NOW, not the URL it was opened
 *     with (`browserUrl` never changes after creation).
 *  3. "Start fresh" restores no panels.
 *
 * A browser panel with tabs (#214) saves each tab at its live URL, in strip
 * order, and the shown one (`activeTabId`); `browserUrl` is its first tab's, so
 * a build from before tabs opens the panel on a page it had. Private panels
 * (all their tabs are private) are left out whole, as before.
 */
import { persistablePanels } from '../store/data';
import type { ActiveArrangement } from '../store/arrangement';
import type { StartupMode } from '../store/startup';

interface PanelLike {
  id: string;
  kind?: string;
  hidden?: boolean;
  minimized: boolean;
  zIndex: number;
  browserUrl?: string;
  browserProfile?: unknown;
  browserTabs?: readonly { id: string; url: string }[];
  activeTabId?: string;
}

export interface SavedWorkspace<P> {
  panels: P[];
  nextZ: number;
  /** The panel that was in front, if any was visible. */
  activeId: string | null;
  /** The arrangement the user had applied, if they had not edited it since. */
  arrangement: ActiveArrangement | null;
}

/** The visible panel on top of the stack, of any kind. */
export function activePanelId(panels: readonly PanelLike[]): string | null {
  let best: PanelLike | null = null;
  for (const p of panels) {
    if (p.hidden || p.minimized) continue;
    if (!best || p.zIndex > best.zIndex) best = p;
  }
  return best?.id ?? null;
}

/**
 * Query or fragment names that mark a URL as good for one use only (an OAuth or SAML callback, a
 * ticket). Same list as `ONE_SHOT_PARAMS` in `src-tauri/src/adblock/mod.rs`, plus `session`.
 */
const ONE_SHOT_PARAMS = new Set([
  'code', 'state', 'id_token', 'access_token', 'refresh_token', 'samlresponse', 'token', 'ticket', 'assertion', 'session_state', 'session',
]);

/** Whether restoring `url` would replay a sign-in callback. */
export function isOneShotUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return false;
  }
  const frag = u.hash.replace(/^#/, '');
  const fragQuery = frag.includes('?') ? frag.slice(frag.indexOf('?') + 1) : frag;
  const keys = [...u.searchParams.keys(), ...new URLSearchParams(fragQuery).keys()];
  return keys.some((k) => ONE_SHOT_PARAMS.has(k.toLowerCase()));
}

/** The URL to save for a live one: itself, or the same page without query and fragment. */
export function restorableUrl(live: string): string {
  if (!isOneShotUrl(live)) return live;
  try {
    const u = new URL(live);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '';
  }
}

export function buildWorkspaceSnapshot<P extends PanelLike>(
  panels: readonly P[],
  nextZ: number,
  opts: { currentUrl?: (panelId: string) => string | null; arrangement?: ActiveArrangement | null } = {},
): SavedWorkspace<P> {
  // A tab sitting on a sign-in callback is saved without its one-shot parameters.
  const urlNow = (tabId: string, fallback: string | undefined): string | undefined => {
    const live = opts.currentUrl?.(tabId);
    return (live && restorableUrl(live)) || fallback;
  };
  const saved = persistablePanels(panels).map((p) => {
    if (p.kind !== 'browser') return p;
    if (p.browserTabs && p.browserTabs.length > 0) {
      const browserTabs = p.browserTabs.map((tab) => ({ id: tab.id, url: urlNow(tab.id, tab.url) ?? tab.url }));
      const activeTabId = browserTabs.some((tab) => tab.id === p.activeTabId) ? p.activeTabId : browserTabs[0]!.id;
      return { ...p, browserTabs, activeTabId, browserUrl: browserTabs[0]!.url };
    }
    const url = urlNow(p.id, undefined);
    return url ? { ...p, browserUrl: url } : p;
  });
  return {
    panels: saved,
    nextZ,
    activeId: activePanelId(saved),
    arrangement: opts.arrangement ?? null,
  };
}

/** What to restore on launch: `null` means leave the canvas empty. */
export function planRestore<P>(
  mode: StartupMode,
  saved: { panels?: P[]; nextZ?: number; activeId?: string | null; arrangement?: ActiveArrangement | null } | null,
): { panels: P[]; nextZ?: number; activeId: string | null; arrangement: ActiveArrangement | null } | null {
  if (mode === 'fresh') return null;
  if (!saved?.panels?.length) return null;
  const activeId =
    typeof saved.activeId === 'string' && (saved.panels as unknown as PanelLike[]).some((p) => p.id === saved.activeId)
      ? saved.activeId
      : null;
  const a = saved.arrangement;
  const arrangement =
    a && typeof a.id === 'string' && a.canvas && typeof a.canvas.width === 'number' ? a : null;
  return { panels: saved.panels, nextZ: saved.nextZ, activeId, arrangement };
}
