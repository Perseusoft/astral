/**
 * A bounded in-memory record of why a page webview was hidden or shown again.
 *
 * Instrumentation only (DX-21, #78): nothing here changes what is hidden. An
 * entry holds a timestamp, the panel id, a reason and, for popups and sibling
 * panels, a static kind label. Never a URL, a title or page content.
 *
 * Only transitions are recorded (a hide, a change of reason, a show), not every
 * resync, so the ring is not flooded by the per-frame sync.
 */

export type HideReason = 'popup' | 'sibling' | 'sidebar' | 'global' | 'minimized' | 'offcanvas' | 'reader' | 'closing' | 'inactive' | 'drop';

export interface OcclusionEntry {
  ts: number;
  tabId: string;
  /** `null` is a show (the webview is back on screen). */
  reason: HideReason | null;
  /** Static kind of the occluder, e.g. `popup` or `devtools-resize`. */
  occluder?: string;
}

export const OCCLUSION_LOG_MAX = 200;

const ring: OcclusionEntry[] = [];
const current = new Map<string, HideReason | null>();

/** `popup-12` -> `popup`, `devtools-resize:<tab>` -> `devtools-resize`. */
export function occluderKind(id: string): string {
  return id.split(':')[0].replace(/-\d+$/, '').slice(0, 40);
}

function push(entry: OcclusionEntry): void {
  ring.push(entry);
  if (ring.length > OCCLUSION_LOG_MAX) ring.splice(0, ring.length - OCCLUSION_LOG_MAX);
}

export const occlusionLog = {
  recordHide(tabId: string, reason: HideReason, occluder?: string): void {
    if (current.get(tabId) === reason) return;
    current.set(tabId, reason);
    const entry: OcclusionEntry = { ts: Date.now(), tabId, reason };
    if (occluder) entry.occluder = occluder;
    push(entry);
  },

  recordShow(tabId: string): void {
    // Not hidden before (or never seen): nothing to record.
    if (!current.get(tabId)) return;
    current.set(tabId, null);
    push({ ts: Date.now(), tabId, reason: null });
  },

  /** The tab is gone; forget its state. */
  forget(tabId: string): void {
    current.delete(tabId);
  },

  /** A copy of the ring, oldest first. */
  entries(): OcclusionEntry[] {
    return ring.map((e) => ({ ...e }));
  },

  /** The reason this tab is hidden now, or `null`. */
  reasonOf(tabId: string): HideReason | null {
    return current.get(tabId) ?? null;
  },

  resetForTests(): void {
    ring.length = 0;
    current.clear();
  },
};

if (import.meta.env?.DEV && typeof window !== 'undefined') {
  (window as unknown as { __astralOcclusion?: () => OcclusionEntry[] }).__astralOcclusion = () => occlusionLog.entries();
}
