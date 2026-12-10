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

export function buildWorkspaceSnapshot<P extends PanelLike>(
  panels: readonly P[],
  nextZ: number,
  opts: { currentUrl?: (panelId: string) => string | null; arrangement?: ActiveArrangement | null } = {},
): SavedWorkspace<P> {
  const saved = persistablePanels(panels).map((p) => {
    if (p.kind !== 'browser') return p;
    const live = opts.currentUrl?.(p.id);
    return live ? { ...p, browserUrl: live } : p;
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
