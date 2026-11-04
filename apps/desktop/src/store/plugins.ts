/**
 * Local app plugins — the frontend's view of Rust's `PluginBroker`
 * (docs/Astral_Plugins.md §5.4, §7, §10.5).
 *
 * Rust owns everything that matters: discovery, the token, the stream, scopes,
 * audit. This module keeps what the UI draws:
 *
 *  • **Summaries** from `plugins_list`, patched by `plugin:presence`.
 *  • **The last canonical state** per plugin from `plugin:state` (asked for
 *    once with `plugin_state` when a plugin is first seen connected, because an
 *    HMR reload misses earlier events — the streaming bridge's reasoning).
 *  • **Start stamps** for the now-playing pill: a music/video plugin that goes
 *    from not playing to playing gets a stamp from the media counter shared
 *    with the streaming and in-app sources (`nextMediaStamp`), so
 *    `pickNowPlayingSource` compares like with like.
 *
 * Coexistence (§7.1, owner's decision): a plugin starting to play never
 * pauses anything in Astral **unless** that plugin's `pauseAstralVideo`
 * option is on. The plugin's audio is not Astral's; nothing here calls
 * `media_local_state`.
 *
 * Plain signals with whole-value replacement, as in `streaming-media.ts`.
 */

import { createSignal } from 'solid-js';

import {
  PLUGIN_PRESENCE_EVENT,
  PLUGIN_QUEUE_EVENT,
  PLUGIN_STATE_EVENT,
  currentPluginBackend,
  pluginAction,
  pluginLaunch,
  pluginRevoke,
  pluginSetOption,
  pluginState,
  pluginsList,
  type PluginPresenceEvent,
  type PluginStateEvent,
  type PluginSummary,
} from '../lib/commands';
import { isTauri } from '../lib/platform';
import type { SourceCandidate } from '../lib/now-playing-source';
import {
  isPluginStatus,
  normalizeSummary,
  playbackView,
  profileOf,
  readPluginError,
  type PluginError,
} from '../lib/plugin-types';
import {
  controlRequest,
  type MusicControl,
  type MusicPlayerAction,
  type MusicPlayerView,
  type RepeatMode,
} from '@astral/uadp-renderer';
import { nextMediaStamp, pauseAstralPlayback } from './streaming-media';

/** The option key of §7.1's opt-in. */
export const PAUSE_ASTRAL_VIDEO_OPTION = 'pauseAstralVideo';

const [summaries, setSummaries] = createSignal<readonly PluginSummary[]>([]);
const [states, setStates] = createSignal<ReadonlyMap<string, unknown>>(new Map());
const [starts, setStarts] = createSignal<ReadonlyMap<string, number>>(new Map());
const [queueRevs, setQueueRevs] = createSignal<ReadonlyMap<string, number>>(new Map());
const [errors, setErrors] = createSignal<ReadonlyMap<string, PluginError>>(new Map());
const [loaded, setLoaded] = createSignal(false);
const [listError, setListError] = createSignal<string | null>(null);

/* ── Reading ──────────────────────────────────────────────────────────── */

export const pluginsStore = {
  /** Every plugin Rust knows, in its order. */
  list: (): readonly PluginSummary[] => summaries(),
  get: (id: string): PluginSummary | undefined => summaries().find((p) => p.id === id),
  /** The last canonical state, or `null`. Untrusted. */
  state: (id: string): unknown => states().get(id) ?? null,
  /** The last action error for a plugin, for the UI to say once. */
  error: (id: string): PluginError | null => errors().get(id) ?? null,
  /** Bumped on each `plugin:queue`; a queue view reloads when it changes. */
  queueRevision: (id: string): number => queueRevs().get(id) ?? 0,
  /** `plugins_list` answered at least once. */
  loaded: () => loaded(),
  /** `plugins_list` failed (no backend yet → "command not found"). */
  listError: () => listError(),
};

/** A music/video plugin's playback, read. */
export function pluginPlayback(id: string): MusicPlayerView | null {
  const p = pluginsStore.get(id);
  if (!p || !profileOf(p.type).nowPlaying) return null;
  return playbackView(states().get(id));
}

export interface PluginNowPlaying {
  summary: PluginSummary;
  view: MusicPlayerView;
  startedAt: number;
}

/**
 * The plugin the topbar pill would show: a connected music/video plugin with
 * something loaded. Several → the one that started last, then a playing one.
 */
export function pluginNowPlaying(): PluginNowPlaying | null {
  let best: PluginNowPlaying | null = null;
  for (const summary of summaries()) {
    if (summary.status !== 'connected' || !profileOf(summary.type).nowPlaying) continue;
    const view = playbackView(states().get(summary.id));
    if (!view?.item) continue;
    const startedAt = starts().get(summary.id) ?? 0;
    const cand = { summary, view, startedAt };
    if (!best || startedAt > best.startedAt || (startedAt === best.startedAt && view.playing && !best.view.playing)) {
      best = cand;
    }
  }
  return best;
}

/** `pickNowPlayingSource`'s third argument. */
export function pluginSourceCandidate(): SourceCandidate {
  const np = pluginNowPlaying();
  return np ? { present: true, playing: np.view.playing, startedAt: np.startedAt } : { present: false, playing: false, startedAt: 0 };
}

/* ── Applying ─────────────────────────────────────────────────────────── */

function replaceSummary(next: PluginSummary): void {
  setSummaries((prev) => {
    const i = prev.findIndex((p) => p.id === next.id);
    if (i < 0) return [...prev, next];
    const copy = prev.slice();
    copy[i] = next;
    return copy;
  });
}

function dropState(id: string): void {
  setStates((prev) => {
    if (!prev.has(id)) return prev;
    const next = new Map(prev);
    next.delete(id);
    return next;
  });
}

function setError(id: string, error: PluginError | null): void {
  setErrors((prev) => {
    if (!error && !prev.has(id)) return prev;
    const next = new Map(prev);
    if (error) next.set(id, error);
    else next.delete(id);
    return next;
  });
}

/** A summary from Rust (list row, pairing answer). Unusable values are dropped. */
export function upsertPluginSummary(raw: unknown): PluginSummary | null {
  const s = normalizeSummary(raw);
  if (!s) return null;
  replaceSummary(s);
  if (s.status !== 'connected') dropState(s.id);
  return s;
}

/** `plugin:presence`. */
export function applyPluginPresence(e: PluginPresenceEvent): void {
  if (!e || typeof e.pluginId !== 'string' || !isPluginStatus(e.status)) return;
  const current = pluginsStore.get(e.pluginId);
  if (!current) {
    // A plugin we have not listed yet: the list has its name, version, actions.
    void refreshPlugins();
    return;
  }
  replaceSummary({ ...current, status: e.status, type: typeof e.type === 'string' ? e.type : current.type });
  if (e.status !== 'connected') {
    // App closed, unreachable or revoked: the pill goes, without an error (§7).
    dropState(e.pluginId);
  } else if (!states().has(e.pluginId)) {
    void fetchState(e.pluginId);
  }
}

/** `plugin:state` (or `plugin_state`'s answer, or a control's returned state). */
export function applyPluginState(e: PluginStateEvent): void {
  if (!e || typeof e.pluginId !== 'string') return;
  const id = e.pluginId;
  const summary = pluginsStore.get(id);
  if (e.state === null || e.state === undefined) {
    dropState(id);
    return;
  }
  const prevPlaying = summary ? !!pluginPlayback(id)?.playing : false;
  setStates((prev) => {
    const next = new Map(prev);
    next.set(id, e.state);
    return next;
  });
  if (!summary || !profileOf(summary.type).nowPlaying) return;
  const nowPlaying = !!playbackView(e.state)?.playing;
  if (nowPlaying && !prevPlaying) {
    setStarts((prev) => new Map(prev).set(id, nextMediaStamp()));
    if (summary.options?.[PAUSE_ASTRAL_VIDEO_OPTION] === true) pauseAstralPlayback();
  }
}

/** `plugin:queue` (SDK C6): the queue changed. */
export function applyPluginQueue(e: { pluginId?: unknown }): void {
  if (!e || typeof e.pluginId !== 'string') return;
  const id = e.pluginId;
  setQueueRevs((prev) => new Map(prev).set(id, (prev.get(id) ?? 0) + 1));
}

async function fetchState(id: string): Promise<void> {
  try {
    const state = await pluginState(id);
    // An event that arrived meanwhile is newer; keep it.
    if (!states().has(id) && state !== null && state !== undefined) {
      const p = pluginsStore.get(id);
      applyPluginState({ pluginId: id, type: p?.type ?? 'generic', state });
    }
  } catch (error) {
    console.warn(`[plugins] plugin_state(${id}) failed:`, error);
  }
}

/** Ask Rust for the list again. Never throws; a failure is `listError()`. */
export async function refreshPlugins(): Promise<void> {
  try {
    const raw = await pluginsList();
    const list = (Array.isArray(raw) ? raw : []).map(normalizeSummary).filter((s): s is PluginSummary => s !== null);
    setSummaries(list);
    setListError(null);
    const keep = new Set(list.filter((p) => p.status === 'connected').map((p) => p.id));
    setStates((prev) => {
      const next = new Map([...prev].filter(([id]) => keep.has(id)));
      return next.size === prev.size ? prev : next;
    });
    for (const id of keep) if (!states().has(id)) void fetchState(id);
  } catch (error) {
    setListError(readPluginError(error).message || String(error));
  } finally {
    setLoaded(true);
  }
}

/* ── Doing ────────────────────────────────────────────────────────────── */

/**
 * Run a manifest action through Rust. Records (and returns `null` on) a
 * failure, so a button can stay simple; the caller that needs the error reads
 * `pluginsStore.error(id)`.
 */
export async function runPluginAction(id: string, action: string, params: Record<string, unknown> = {}): Promise<unknown | null> {
  try {
    const result = await pluginAction(id, action, params);
    setError(id, null);
    return result;
  } catch (error) {
    const e = readPluginError(error);
    setError(id, e);
    console.warn(`[plugins] ${id} ${action} failed:`, e.message);
    return null;
  }
}

/** A playback control. A returned `uadp:playback_state` is applied at once (no wait for the event). */
export async function controlPlugin(
  id: string,
  control: MusicControl,
  value?: number | boolean | RepeatMode,
): Promise<void> {
  await sendPlayerAction(id, controlRequest(control, value));
}

/** A `music_player` request, as the component emitted it (already bounded). */
export async function sendPlayerAction(id: string, req: MusicPlayerAction): Promise<void> {
  const result = await runPluginAction(id, req.action, { ...req.params });
  if (result && typeof result === 'object' && (result as Record<string, unknown>).uadp_type === 'uadp:playback_state') {
    applyPluginState({ pluginId: id, type: pluginsStore.get(id)?.type ?? 'music', state: result });
  }
}

/** Set a per-plugin option; shown at once, reverted if Rust refuses. */
export async function setPluginOption(id: string, key: string, value: unknown): Promise<boolean> {
  const before = pluginsStore.get(id);
  if (!before) return false;
  replaceSummary({ ...before, options: { ...(before.options ?? {}), [key]: value } });
  try {
    await pluginSetOption(id, key, value);
    return true;
  } catch (error) {
    const now = pluginsStore.get(id);
    if (now) replaceSummary({ ...now, options: before.options ?? null });
    setError(id, readPluginError(error));
    return false;
  }
}

/** Disconnect: Rust forgets the token. The row goes back to *discovered*. */
export async function revokePlugin(id: string): Promise<PluginError | null> {
  try {
    await pluginRevoke(id);
    const p = pluginsStore.get(id);
    if (p) {
      replaceSummary({
        ...p,
        status: p.status === 'absent' ? 'absent' : 'discovered',
        paired: false,
        scopes: [],
        pairedAt: null,
        endpoints: p.endpoints.map((e) => ({ ...e, granted: e.scopes.length === 0 })),
      });
    }
    dropState(id);
    // Rust's row is the truth (`canLaunch`, `endpoints[].granted`); read it again.
    void refreshPlugins();
    return null;
  } catch (error) {
    return readPluginError(error);
  }
}

export async function launchPlugin(id: string): Promise<PluginError | null> {
  try {
    await pluginLaunch(id);
    return null;
  } catch (error) {
    return readPluginError(error);
  }
}

/* ── Wiring ───────────────────────────────────────────────────────────── */

/**
 * Listen first, then list — the same order as the streaming bridge. Call once
 * from the app shell; returns the cleanup. Outside Tauri, only a backend that
 * can push events (the fixture backend) is wired.
 */
export function installPluginsBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  const backend = currentPluginBackend();
  let disposed = false;
  const stops: Array<() => void> = [];
  const onEvent = (event: string, payload: unknown) => {
    if (event === PLUGIN_PRESENCE_EVENT) applyPluginPresence(payload as PluginPresenceEvent);
    else if (event === PLUGIN_STATE_EVENT) applyPluginState(payload as PluginStateEvent);
    else if (event === PLUGIN_QUEUE_EVENT) applyPluginQueue(payload as { pluginId?: unknown });
  };

  if (backend.listen) {
    stops.push(backend.listen(onEvent));
    void refreshPlugins();
  } else if (isTauri()) {
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const pair = await Promise.all([
          listen<PluginPresenceEvent>(PLUGIN_PRESENCE_EVENT, (e) => onEvent(PLUGIN_PRESENCE_EVENT, e.payload)),
          listen<PluginStateEvent>(PLUGIN_STATE_EVENT, (e) => onEvent(PLUGIN_STATE_EVENT, e.payload)),
          listen<unknown>(PLUGIN_QUEUE_EVENT, (e) => onEvent(PLUGIN_QUEUE_EVENT, e.payload)),
        ]);
        if (disposed) {
          pair.forEach((stop) => stop());
          return;
        }
        stops.push(...pair);
        await refreshPlugins();
      } catch (error) {
        console.warn('[plugins] bridge unavailable:', error);
      }
    })();
  }

  return () => {
    disposed = true;
    stops.splice(0).forEach((stop) => stop());
  };
}

/** Cold start, for tests. */
export function resetPluginsForTests(): void {
  setSummaries([]);
  setStates(new Map());
  setStarts(new Map());
  setQueueRevs(new Map());
  setErrors(new Map());
  setLoaded(false);
  setListError(null);
}
