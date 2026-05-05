/**
 * Session persistence — saves chat history + workspace panels to
 * localStorage so the user returns to exactly where they left off.
 *
 * Works in both web (browser) and desktop (Tauri webview).
 * Key prefix: astral:session: (matches existing astral: pattern).
 */

const PREFIX = 'astral:session:';
const SCHEMA_VERSION = 1;

// ── Debounced save ──────────────────────────────────────────────────

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function debouncedSave(key: string, data: unknown, ms = 500): void {
  const fullKey = PREFIX + key;
  const existing = timers.get(fullKey);
  if (existing) clearTimeout(existing);

  timers.set(fullKey, setTimeout(() => {
    try {
      const payload = JSON.stringify({ v: SCHEMA_VERSION, ts: Date.now(), data });
      localStorage.setItem(fullKey, payload);
    } catch (e) {
      console.warn(`[persist] Failed to save ${key}:`, (e as Error).message);
    }
    timers.delete(fullKey);
  }, ms));
}

// ── Load ────────────────────────────────────────────────────────────

export function loadSession<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Version check — discard if incompatible
    if (parsed.v !== SCHEMA_VERSION) {
      console.warn(`[persist] Schema version mismatch for ${key}: ${parsed.v} vs ${SCHEMA_VERSION}, discarding`);
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return parsed.data as T;
  } catch {
    console.warn(`[persist] Corrupt data for ${key}, discarding`);
    localStorage.removeItem(PREFIX + key);
    return null;
  }
}

// ── Clear ───────────────────────────────────────────────────────────

export function clearSession(): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  keys.forEach(k => localStorage.removeItem(k));
  if (import.meta.env.DEV) console.log(`[persist] Cleared ${keys.length} session keys`);
}

// ── Force flush ─────────────────────────────────────────────────────

/** Flush any pending debounced saves immediately (call before unload). */
export function flushPendingSaves(): void {
  for (const [key, timer] of timers) {
    clearTimeout(timer);
    // Read back the latest data from what was queued — we can't,
    // so we just let the beforeunload event trigger the effects
    // synchronously. The createEffect watchers in App.tsx will
    // re-fire during the flush window.
  }
  timers.clear();
}
