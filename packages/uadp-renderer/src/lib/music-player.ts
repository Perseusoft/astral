/**
 * `music_player` — the model behind the component (Astral_Plugins.md §7.2).
 *
 * The component receives a `uadp:playback_state` (Astral_Plugins_SDK.md §6.3)
 * from a local plugin: a separate process Astral does not trust. Every field is
 * read defensively here, once, into a {@link MusicPlayerView}; the component
 * draws the view and never touches the raw object. Nothing in this file renders
 * HTML from plugin text — titles are text nodes, and an artwork URL is only
 * kept when it is an inline `data:image/…` (the plugin's own cover endpoint
 * needs the pairing token, which never reaches the webview; Rust inlines it).
 *
 * No audio and no `<video>`: the music plays in the plugin. The component
 * shows state and emits control requests through {@link MusicPlayerAction},
 * which the host routes to `plugin_action`.
 */

/** `capabilities` of a `uadp:playback_state`: what this app can do right now. */
export interface PlaybackCapabilities {
  seek: boolean;
  volume: boolean;
  shuffle: boolean;
  repeat: boolean;
  previous: boolean;
}

export type RepeatMode = 'off' | 'all' | 'one';

/** A `uadp:playback_state`, read and bounded. */
export interface MusicPlayerView {
  id: string;
  /** The pill's text: "Title — Artist". */
  label: string;
  playing: boolean;
  /** `null` when nothing is loaded. */
  item: MusicItemView | null;
  /** Seconds, clamped to `[0, duration]` when the duration is known. */
  position: number;
  capabilities: PlaybackCapabilities;
  /** `0..1`, `null` when not reported. */
  volume: number | null;
  shuffle: boolean;
  repeat: RepeatMode;
  device: string | null;
}

export interface MusicItemView {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Seconds, `null` when unknown. */
  duration: number | null;
  /** Only a `data:image/…` URL survives the read. */
  artwork: string | null;
}

/** A control the player can ask for. Names follow `playback.control` (SDK §7). */
export type MusicControl =
  | 'play'
  | 'pause'
  | 'toggle'
  | 'next'
  | 'previous'
  | 'seek'
  | 'volume'
  | 'shuffle'
  | 'repeat';

/** What the component asks its host to do. The host maps it onto `plugin_action`. */
export interface MusicPlayerAction {
  /** The manifest action (`playback.control`). */
  action: 'playback.control';
  params: { action: MusicControl; position_s?: number; value?: number; on?: boolean; mode?: RepeatMode };
}

/** Longest string kept from a plugin. Longer text is cut, never trusted to wrap. */
export const MUSIC_TEXT_MAX = 300;

const NO_CAPABILITIES: PlaybackCapabilities = {
  seek: false,
  volume: false,
  shuffle: false,
  repeat: false,
  previous: false,
};

function rec(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** A plugin string as plain, bounded text. Non-strings become `''`. */
export function plainText(v: unknown, max = MUSIC_TEXT_MAX): string {
  if (typeof v !== 'string') return '';
  // Control characters (bar tab/newline) carry nothing a label needs and can
  // reorder or hide text in some renderers.
  // eslint-disable-next-line no-control-regex
  const clean = v.replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * An artwork URL a webview may load without help: inline raster or SVG data.
 * SVG in an `<img>` runs no script. Anything else — the plugin's loopback cover
 * endpoint (it needs the token), the open Internet (the SDK forbids it) — is
 * dropped and the component draws its placeholder.
 */
export function safeArtwork(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (v.length > 2_000_000) return null;
  return /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i.test(v) ? v : null;
}

function readItem(raw: unknown): MusicItemView | null {
  const it = rec(raw);
  if (!it) return null;
  const id = plainText(it.id, 200);
  const title = plainText(it.title) || plainText(it.label);
  if (!id && !title) return null;
  const creator = rec(it.creator);
  const artist = plainText(creator?.name) || plainText(it.artist);
  let album = plainText(it.album);
  if (!album) {
    // `ext.<service>.album` is where the SDK example puts it.
    const ext = rec(it.ext);
    if (ext) {
      for (const block of Object.values(ext)) {
        const a = plainText(rec(block)?.album);
        if (a) {
          album = a;
          break;
        }
      }
    }
  }
  const duration = finite(it.duration_s);
  return {
    id,
    title,
    artist,
    album,
    duration: duration !== null && duration > 0 ? duration : null,
    artwork: safeArtwork(it.thumbnail_url) ?? safeArtwork(it.artwork),
  };
}

function readCapabilities(raw: unknown): PlaybackCapabilities {
  const c = rec(raw);
  if (!c) return { ...NO_CAPABILITIES };
  return {
    seek: c.seek === true,
    volume: c.volume === true,
    shuffle: c.shuffle === true,
    repeat: c.repeat === true,
    previous: c.previous === true,
  };
}

/**
 * Read a `uadp:playback_state`. `null` when the value is not one at all (wrong
 * type, not an object). A state with `item: null` is a valid "nothing loaded".
 */
export function readMusicPlayer(raw: unknown): MusicPlayerView | null {
  const s = rec(raw);
  if (!s) return null;
  if (s.uadp_type !== undefined && s.uadp_type !== 'uadp:playback_state') return null;
  const item = readItem(s.item);
  const pos = finite(s.position_s) ?? 0;
  const position = Math.max(0, item?.duration ? Math.min(pos, item.duration) : pos);
  const vol = finite(s.volume);
  const repeat = s.repeat === 'all' || s.repeat === 'one' ? s.repeat : 'off';
  const fallbackLabel = item ? (item.artist ? `${item.title} — ${item.artist}` : item.title) : '';
  return {
    id: plainText(s.id, 200),
    label: plainText(s.label) || fallbackLabel,
    playing: s.playing === true && item !== null,
    item,
    position,
    capabilities: readCapabilities(s.capabilities),
    volume: vol === null ? null : Math.max(0, Math.min(1, vol)),
    shuffle: s.shuffle === true,
    repeat,
    device: plainText(s.device) || null,
  };
}

/**
 * Whether the state alone allows a control. The host further narrows this by
 * what the manifest declares and the scopes granted (`supports` prop).
 */
export function stateAllows(view: MusicPlayerView, control: MusicControl): boolean {
  switch (control) {
    case 'play':
    case 'pause':
    case 'toggle':
      return view.item !== null;
    case 'next':
      return true;
    case 'previous':
      return view.capabilities.previous;
    case 'seek':
      return view.capabilities.seek && !!view.item?.duration;
    case 'volume':
      return view.capabilities.volume;
    case 'shuffle':
      return view.capabilities.shuffle;
    case 'repeat':
      return view.capabilities.repeat;
  }
}

/** `0..100`, or `null` when there is no bar to draw. */
export function progressPercent(view: MusicPlayerView): number | null {
  const d = view.item?.duration;
  if (!d) return null;
  return Math.min(100, Math.max(0, (view.position / d) * 100));
}

/** `m:ss`, or `h:mm:ss` past an hour. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 && m < 10 ? `0${m}` : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${s < 10 ? '0' : ''}${s}`;
}

/** A seek target from a click at `fraction` of the bar, bounded to the item. */
export function seekTarget(view: MusicPlayerView, fraction: number): number | null {
  const d = view.item?.duration;
  if (!d || !Number.isFinite(fraction)) return null;
  return Math.round(Math.max(0, Math.min(1, fraction)) * d * 10) / 10;
}

/** The request for a control, with its parameter bounded. */
export function controlRequest(control: MusicControl, value?: number | boolean | RepeatMode): MusicPlayerAction {
  const params: MusicPlayerAction['params'] = { action: control };
  if (control === 'seek' && typeof value === 'number' && Number.isFinite(value)) params.position_s = Math.max(0, value);
  if (control === 'volume' && typeof value === 'number' && Number.isFinite(value)) {
    params.value = Math.round(Math.max(0, Math.min(1, value)) * 100) / 100;
  }
  if (control === 'shuffle' && typeof value === 'boolean') params.on = value;
  if (control === 'repeat' && (value === 'off' || value === 'all' || value === 'one')) params.mode = value;
  return { action: 'playback.control', params };
}

/** `off → all → one → off`. */
export function nextRepeat(mode: RepeatMode): RepeatMode {
  return mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off';
}

/**
 * The event a `music_player` dispatches on `window` when no host handler was
 * passed (rendered through the generic `AstralComponent` registry). Cancelable:
 * a host that handled it calls `preventDefault()`.
 */
export const MUSIC_PLAYER_ACTION_EVENT = 'astral:music-player-action';

export interface MusicPlayerActionDetail extends MusicPlayerAction {
  /** The `id` of the playback state that asked (e.g. `homefi:playback`). */
  stateId: string;
}
