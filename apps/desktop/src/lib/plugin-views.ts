/**
 * Which views a plugin's panel shows, and the ComponentConfig each draws with
 * (docs/Astral_Plugins.md §6.2 "UI por defecto", §7).
 *
 * The type decides the default views; the manifest (declared actions) and the
 * granted scopes decide which of them exist for *this* plugin. A view whose
 * action the plugin does not declare is not offered — that is how a plugin
 * that skips the optional `queue.list` loses a tab rather than shows an error.
 */

import type { ComponentConfig } from '@astral/uadp-core';
import { defaultConfigs, plainText } from '@astral/uadp-renderer';

import type { PluginSummary } from './commands';
import { canRun, pluginTypeOf } from './plugin-types';

export type PluginViewId = 'now' | 'library' | 'playlists' | 'search' | 'actions';

export interface PluginView {
  id: PluginViewId;
  labelKey: string;
  /** The manifest action that feeds it (`null` for views fed by state). */
  action: string | null;
}

/** The music profile's optional actions, with the scope each needs. */
export const MUSIC_ACTIONS = {
  queueList: { action: 'queue.list', scope: 'player:read' },
  queueAdd: { action: 'queue.add', scope: 'queue:write' },
  queuePlay: { action: 'queue.play', scope: 'player:control' },
  queueRemove: { action: 'queue.remove', scope: 'queue:write' },
  libraryList: { action: 'library.list', scope: 'library:read' },
  playlistList: { action: 'playlist.list', scope: 'library:read' },
  search: { action: 'search.catalog', scope: 'library:read' },
} as const;

export type MusicActionKey = keyof typeof MUSIC_ACTIONS;

export function musicCan(summary: PluginSummary, key: MusicActionKey): boolean {
  const a = MUSIC_ACTIONS[key];
  return canRun(summary, a.action, a.scope);
}

/** The panel's tabs. */
export function pluginViews(summary: PluginSummary): PluginView[] {
  const type = pluginTypeOf(summary.type);
  if (type === 'music' || type === 'video') {
    const views: PluginView[] = [{ id: 'now', labelKey: 'plugins.panel.tab.now', action: null }];
    if (musicCan(summary, 'libraryList')) views.push({ id: 'library', labelKey: 'plugins.panel.tab.library', action: 'library.list' });
    if (type === 'music' && musicCan(summary, 'playlistList')) {
      views.push({ id: 'playlists', labelKey: 'plugins.panel.tab.playlists', action: 'playlist.list' });
    }
    if (musicCan(summary, 'search')) views.push({ id: 'search', labelKey: 'plugins.panel.tab.search', action: 'search.catalog' });
    return views;
  }
  // `generic`, and the types this build has a profile for but no view yet
  // (tasks, notes, messaging): the §6.7 floor.
  return [{ id: 'actions', labelKey: 'plugins.panel.tab.actions', action: null }];
}

/** Whether this type has its own view, or falls to the `generic` floor. */
export function hasTypeView(summary: PluginSummary): boolean {
  const type = pluginTypeOf(summary.type);
  return type === 'music' || type === 'video';
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The `music_player` ComponentConfig for a plugin: the renderer default, with
 * the plugin's declared accent when it is a plain colour. `compact` for the
 * topbar popover, `expanded` for the panel.
 */
export function musicPlayerConfig(summary: PluginSummary, layout: 'compact' | 'expanded' = 'expanded'): ComponentConfig {
  const base = defaultConfigs['uadp:playback_state'];
  const accent = summary.accent && HEX.test(summary.accent) ? summary.accent : base.theme.accent;
  return {
    ...base,
    layout,
    density: layout === 'compact' ? 'compact' : 'comfortable',
    theme: { ...base.theme, accent },
  };
}

/** The config any result object of a plugin draws with: its type's default, else Unknown's. */
export function resultConfig(uadpType: string): ComponentConfig {
  return defaultConfigs[uadpType] ?? defaultConfigs['uadp:unknown'];
}

/* ── Lists ─────────────────────────────────────────────────────────────── */

export interface TrackRow {
  /** Opaque plugin id, passed back as `item_id`. */
  id: string;
  title: string;
  artist: string;
  /** Seconds, `null` when unknown. */
  duration: number | null;
}

export interface Page<T> {
  items: T[];
  /** Opaque; `null` = last page. */
  cursor: string | null;
}

const ITEM_ID = /^[A-Za-z0-9._:~\-/%+=]{1,300}$/;

/**
 * A `queue.list` / `library.list` / `search.catalog` answer (`{ items, cursor }`)
 * as rows. Items without a usable id are dropped: a row whose "Play" cannot
 * name its item is a button that does nothing.
 */
export function readTrackPage(result: unknown): Page<TrackRow> {
  const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  const raw = Array.isArray(result) ? result : Array.isArray(r.items) ? r.items : [];
  const items: TrackRow[] = [];
  for (const it of raw.slice(0, 500)) {
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const id = typeof o.id === 'string' && ITEM_ID.test(o.id) ? o.id : null;
    if (!id) continue;
    const creator = o.creator && typeof o.creator === 'object' ? (o.creator as Record<string, unknown>) : null;
    const d = typeof o.duration_s === 'number' && Number.isFinite(o.duration_s) && o.duration_s > 0 ? o.duration_s : null;
    items.push({
      id,
      title: plainText(o.title) || plainText(o.label) || id,
      artist: plainText(creator?.name) || plainText(o.artist),
      duration: d,
    });
  }
  const cursor = typeof r.cursor === 'string' && r.cursor.length > 0 && r.cursor.length <= 500 ? r.cursor : null;
  return { items, cursor };
}

/** Playlists (`uadp:playlist` objects) from a `playlist.list` answer, for the renderer's Playlist component. */
export function readPlaylists(result: unknown): Array<Record<string, unknown>> {
  const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  const raw = Array.isArray(result) ? result : Array.isArray(r.items) ? r.items : [];
  return raw
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && !Array.isArray(p))
    .filter((p) => p.uadp_type === undefined || p.uadp_type === 'uadp:playlist')
    .slice(0, 200)
    .map((p) => ({ ...p, uadp_type: 'uadp:playlist' }));
}
