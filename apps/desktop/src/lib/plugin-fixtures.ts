/**
 * Plugin fixtures and an in-memory backend that speaks §10.5.
 *
 * Two uses:
 *  - tests (stores, the pill, the pairing dialog) run against these shapes;
 *  - a dev build started with `VITE_ASTRAL_PLUGIN_FIXTURES=1` swaps it in for
 *    Tauri (`setPluginBackend`), so the whole UI can be driven before the Rust
 *    broker exists. Never in a production build: `App` only installs it under
 *    `import.meta.env.DEV`.
 *
 * Shapes follow `docs/Astral_Plugins_SDK.md` §4 and §6.3 (HomeFi's manifest
 * and state) and `lib/commands.ts`. The pairing code is always `123456`, the
 * mock plugin's `--code` convention (§10.4).
 */

import type {
  PluginAuditLine,
  PluginBackend,
  PluginEndpoint,
  PluginPairingStarted,
  PluginStatus,
  PluginSummary,
} from './commands';

export const FIXTURE_CODE = '123456';

const COVER = (hue: number) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="hsl(${hue},60%,45%)"/></svg>`,
  )}`;

export interface FixtureTrack {
  uadp_type: 'uadp:media_item';
  uadp_version: '1.0';
  id: string;
  ts: number;
  label: string;
  type: 'track';
  title: string;
  creator: { name: string };
  duration_s: number;
  thumbnail_url: string;
  ext: Record<string, unknown>;
}

const TRACKS: Array<[string, string, number]> = [
  ['Flowers', 'Miley Cyrus', 200],
  ['Get Lucky', 'Daft Punk', 369],
  ['Midnight City', 'M83', 243],
  ['Bad Guy', 'Billie Eilish', 194],
  ['Clocks', 'Coldplay', 307],
  ['Instant Crush', 'Daft Punk', 337],
  ['Redbone', 'Childish Gambino', 327],
  ['Heat Waves', 'Glass Animals', 238],
];

export function fixtureTrack(i: number): FixtureTrack {
  const [title, artist, duration] = TRACKS[i % TRACKS.length];
  return {
    uadp_type: 'uadp:media_item',
    uadp_version: '1.0',
    id: `trk_${1000 + i}`,
    ts: 1762250000,
    label: `${title} — ${artist}`,
    type: 'track',
    title,
    creator: { name: artist },
    duration_s: duration,
    thumbnail_url: COVER((i * 47) % 360),
    ext: { homefi: { album: `${artist} — Album`, quality: 'FLAC · 16-bit / 44.1 kHz' } },
  };
}

export function fixturePlaybackState(over: Record<string, unknown> = {}): Record<string, unknown> {
  const item = fixtureTrack(0);
  return {
    uadp_type: 'uadp:playback_state',
    uadp_version: '1.0',
    id: 'homefi:playback',
    ts: 1762250123,
    label: item.label,
    item_id: item.id,
    position_s: 42.3,
    playing: true,
    device: 'MacBook Pro speakers',
    item,
    capabilities: { seek: true, volume: true, shuffle: true, repeat: true, previous: true },
    volume: 0.8,
    shuffle: false,
    repeat: 'off',
    ext: { homefi: { eq_active: true, queue_length: 12 } },
    ...over,
  };
}

/** The music profile's routes (`crates/astral-plugins/src/types/music.rs`): action → [method, path, scope, confirm]. */
const MUSIC_ROUTES: Record<string, ['GET' | 'POST', string, string, boolean]> = {
  'playback.state': ['GET', '/uadp/v1/playback', 'player:read', false],
  'playback.control': ['POST', '/uadp/v1/playback/control', 'player:control', false],
  'queue.list': ['GET', '/uadp/v1/queue', 'player:read', false],
  'queue.add': ['POST', '/uadp/v1/queue', 'queue:write', false],
  'queue.play': ['POST', '/uadp/v1/queue/play', 'player:control', false],
  'library.list': ['GET', '/uadp/v1/library/tracks', 'library:read', false],
  'playlist.list': ['GET', '/uadp/v1/playlists', 'library:read', false],
  'search.catalog': ['GET', '/uadp/v1/search', 'library:read', false],
  'playlist.create': ['POST', '/uadp/v1/playlists', 'library:write', true],
  open: ['GET', '/uadp/v1/open', 'player:read', false],
};

function musicEndpoint(action: string): PluginEndpoint {
  const [method, path, scope, confirm] = MUSIC_ROUTES[action];
  return { action, path, method, scope, scopes: [scope], granted: false, confirm, description: null, bodyParams: null };
}

/** What Rust recomputes on every row: `granted` from the held scopes, `paired`. */
export function withGrants(p: PluginSummary, scopes: string[], paired = scopes.length > 0): PluginSummary {
  return {
    ...p,
    scopes,
    paired,
    endpoints: p.endpoints.map((e) => ({ ...e, granted: e.scopes.every((sc) => scopes.includes(sc)) })),
  };
}

export function fixtureMusicSummary(over: Partial<PluginSummary> = {}): PluginSummary {
  const actions = [
    'playback.state',
    'playback.control',
    'queue.list',
    'queue.add',
    'queue.play',
    'library.list',
    'playlist.list',
    'search.catalog',
    'open',
  ];
  const base: PluginSummary = {
    id: 'homefi',
    name: 'HomeFi',
    type: 'music',
    declaredType: 'music',
    version: '1.6.0',
    status: 'connected',
    paired: true,
    scopes: ['player:read', 'player:control', 'queue:write', 'library:read'],
    offeredScopes: ['player:read', 'player:control', 'queue:write', 'library:read', 'library:write'],
    defaultScopes: ['player:read', 'player:control', 'queue:write', 'library:read'],
    actions,
    endpoints: actions.map(musicEndpoint),
    gaps: [],
    pairedAt: 1762250000000,
    canLaunch: true,
    options: { pauseAstralVideo: false },
    accent: '#0891B2',
    message: null,
  };
  const merged = { ...base, ...over };
  // `over.endpoints` is taken as given; otherwise `granted` follows the scopes.
  return over.endpoints ? merged : withGrants(merged, merged.scopes, merged.paired);
}

export function fixtureGenericSummary(over: Partial<PluginSummary> = {}): PluginSummary {
  const base: PluginSummary = {
    id: 'exporter',
    name: 'Exporter',
    type: 'generic',
    declaredType: 'generic',
    version: '0.3.0',
    status: 'connected',
    paired: true,
    scopes: ['export:write', 'export:read'],
    offeredScopes: ['export:read', 'export:write'],
    defaultScopes: ['export:read', 'export:write'],
    actions: ['export.run', 'export.list'],
    endpoints: [
      {
        action: 'export.run',
        path: '/uadp/v1/export',
        method: 'POST',
        scope: 'export:write',
        scopes: ['export:write'],
        granted: true,
        confirm: true,
        description: 'Export the current project to PDF',
        bodyParams: { format: 'pdf|html', path: 'string', pages: 'number?', open_after: 'boolean?' },
      },
      {
        action: 'export.list',
        path: '/uadp/v1/exports',
        method: 'GET',
        scope: 'export:read',
        scopes: ['export:read'],
        granted: true,
        confirm: false,
        description: null,
        bodyParams: { limit: 'number?' },
      },
    ],
    gaps: [],
    pairedAt: 1762250000000,
    canLaunch: true,
    options: {},
    accent: null,
    message: null,
  };
  const merged = { ...base, ...over };
  return over.endpoints ? merged : withGrants(merged, merged.scopes, merged.paired);
}

function page(items: unknown[], cursorIn: unknown, size = 5) {
  const start = typeof cursorIn === 'string' ? Number(cursorIn) || 0 : 0;
  const slice = items.slice(start, start + size);
  const next = start + size < items.length ? String(start + size) : null;
  return { items: slice, cursor: next, total: items.length };
}

/**
 * An in-memory broker. One music plugin (HomeFi, discovered and not paired
 * unless `paired`), one generic plugin, and an absent one.
 */
export function createFixtureBackend(opts: { paired?: boolean; tickMs?: number } = {}): PluginBackend & {
  emit(event: string, payload: unknown): void;
  dispose(): void;
} {
  const handlers = new Set<(event: string, payload: unknown) => void>();
  const emit = (event: string, payload: unknown) => handlers.forEach((h) => h(event, payload));
  const paired = opts.paired ?? false;

  const plugins = new Map<string, PluginSummary>([
    ['homefi', fixtureMusicSummary(paired ? {} : { status: 'discovered', paired: false, scopes: [], pairedAt: null })],
    ['exporter', fixtureGenericSummary()],
    [
      'tasker',
      {
        id: 'tasker', name: 'Tasker', type: 'tasks', declaredType: 'tasks', version: '2.0.0', status: 'absent', paired: true,
        scopes: ['tasks:read'], offeredScopes: ['tasks:read', 'tasks:write'], defaultScopes: ['tasks:read'],
        actions: ['tasks.list'],
        endpoints: [{
          action: 'tasks.list', path: '/uadp/v1/tasks', method: 'GET', scope: 'tasks:read', scopes: ['tasks:read'],
          granted: true, confirm: false, description: null, bodyParams: null,
        }],
        gaps: [], pairedAt: 1762000000000, canLaunch: true, options: {}, accent: null, message: null,
      },
    ],
  ]);
  // What plays *after* the current song, in order; the current one is not in it (SDK C10).
  const queue = [1, 2, 3, 4].map(fixtureTrack);
  const library = Array.from({ length: 23 }, (_, i) => fixtureTrack(i));
  // `playlist.list` returns playlists without `items` (SDK C10; `playlist.get` has them).
  const playlists = ['Focus', 'Road trip', 'Sunday'].map((name, i) => ({
    uadp_type: 'uadp:playlist', uadp_version: '1.0', id: `pl_${i}`, ts: 1762250000, label: name, name,
    owner: { name: 'José' },
  }));
  let state = fixturePlaybackState();
  let pairing: { id: string; scopes: string[]; attempts: number } | null = null;
  const audit: PluginAuditLine[] = [];

  const setStatus = (id: string, status: PluginStatus) => {
    const p = plugins.get(id);
    if (!p) return;
    plugins.set(id, { ...p, status });
    emit('plugin:presence', { pluginId: id, type: p.type, status });
  };
  const publish = () => emit('plugin:state', { pluginId: 'homefi', type: 'music', state });
  const setItem = (item: FixtureTrack) => {
    state = { ...state, item, item_id: item.id, label: item.label, position_s: 0, playing: true };
  };
  const history: FixtureTrack[] = [];
  const publishQueue = () => emit('plugin:queue', { pluginId: 'homefi', type: 'music', queue: { items: queue, cursor: null } });

  const timer = opts.tickMs
    ? setInterval(() => {
        if (plugins.get('homefi')?.status !== 'connected' || !state.playing) return;
        const pos = (state.position_s as number) + opts.tickMs! / 1000;
        state = { ...state, position_s: pos, ts: Math.floor(Date.now() / 1000) };
        publish();
      }, opts.tickMs)
    : null;

  const fail = (code: string, message: string) => Promise.reject(JSON.stringify({ error: code, message }));

  const backend = {
    async invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
      const id = String(args.pluginId ?? '');
      const p = plugins.get(id);
      switch (command) {
        case 'plugins_list':
          return [...plugins.values()] as T;
        case 'plugin_pair_begin':
          if (!p || p.status === 'absent') return fail('unreachable', `${p?.name ?? id} is not open`);
          pairing = { id: `p_${Date.now().toString(16)}`, scopes: (args.scopes as string[]) ?? [], attempts: 0 };
          setStatus(id, 'pairing');
          return { pairingId: pairing.id, expiresIn: 120 } satisfies PluginPairingStarted as T;
        case 'plugin_pair_complete': {
          if (!p || !pairing || pairing.id !== args.pairingId) return fail('pairing_expired', 'The code expired');
          if (args.code !== FIXTURE_CODE) {
            // Three misses close the pairing (SDK C3).
            const left = 3 - ++pairing.attempts;
            if (left <= 0) pairing = null;
            return Promise.reject(JSON.stringify({ error: 'code_invalid', message: 'Wrong code', attempts_left: Math.max(0, left) }));
          }
          const granted = ((args.scopes as string[]) ?? pairing.scopes).filter((s) => p.offeredScopes.includes(s));
          const next: PluginSummary = { ...withGrants(p, granted, true), status: 'connected', pairedAt: Date.now() };
          plugins.set(id, next);
          pairing = null;
          emit('plugin:presence', { pluginId: id, type: p.type, status: 'connected' });
          if (p.type === 'music') publish();
          return next as T;
        }
        case 'plugin_revoke':
          if (p) plugins.set(id, { ...withGrants(p, [], false), status: 'discovered', pairedAt: null });
          emit('plugin:presence', { pluginId: id, type: p?.type ?? 'generic', status: 'discovered' });
          if (p?.type === 'music') emit('plugin:state', { pluginId: id, type: p.type, state: null });
          return undefined as T;
        case 'plugin_state':
          return (p?.type === 'music' && p.status === 'connected' ? state : null) as T;
        case 'plugin_launch':
          if (p) setStatus(id, p.paired ? 'connected' : 'discovered');
          return undefined as T;
        case 'plugin_audit':
          // Newest first, like Rust.
          return audit.slice(-Number(args.limit ?? 50)).reverse() as T;
        case 'plugin_set_option':
          if (p) plugins.set(id, { ...p, options: { ...p.options, [String(args.key)]: args.value } });
          return undefined as T;
        case 'plugin_action': {
          if (!p || p.status !== 'connected') return fail('unreachable', 'Not connected');
          const action = String(args.action);
          const params = (args.params ?? {}) as Record<string, unknown>;
          audit.push({ ts: Date.now(), plugin: id, tool: `plugin:${id}:${action}`, via: 'ui', ok: true });
          if (id === 'exporter') {
            return { uadp_type: 'uadp:download', uadp_version: '1.0', id: 'exp_1', ts: 1762250000, label: `Export (${String(params.format ?? 'pdf')})`, ext: {} } as T;
          }
          switch (action) {
            case 'playback.control': {
              const a = params.action;
              if (a === 'toggle') state = { ...state, playing: !state.playing };
              else if (a === 'play') state = { ...state, playing: true };
              else if (a === 'pause') state = { ...state, playing: false };
              else if (a === 'next') {
                const nextItem = queue.shift();
                if (!nextItem) return fail('invalid_state', 'Nothing after this song');
                history.push(state.item as FixtureTrack);
                setItem(nextItem);
                publishQueue();
              } else if (a === 'previous') {
                const prev = history.pop();
                if (prev) {
                  queue.unshift(state.item as FixtureTrack);
                  setItem(prev);
                  publishQueue();
                } else state = { ...state, position_s: 0 };
              }
              else if (a === 'seek') state = { ...state, position_s: Number(params.position_s) || 0 };
              else if (a === 'volume') state = { ...state, volume: Number(params.value) };
              else if (a === 'shuffle') state = { ...state, shuffle: params.on === true };
              else if (a === 'repeat') state = { ...state, repeat: params.mode };
              else return fail('unknown_action', 'Unknown action');
              publish();
              return state as T;
            }
            case 'queue.list':
              return page(queue, params.cursor, 50) as T;
            case 'queue.add': {
              const t = library.find((x) => x.id === params.item_id);
              if (!t) return fail('not_found', 'Unknown item');
              queue.splice(params.next ? 0 : queue.length, 0, t);
              publishQueue();
              return page(queue, null, 50) as T;
            }
            case 'queue.play': {
              // Only items already in the queue (SDK C10).
              const i = queue.findIndex((x) => x.id === params.item_id);
              if (i < 0) return fail('not_found', 'Not in the queue');
              history.push(state.item as FixtureTrack, ...queue.slice(0, i));
              const [item] = queue.splice(0, i + 1).slice(-1);
              setItem(item);
              publish();
              publishQueue();
              return state as T;
            }
            case 'library.list':
              return page(library, params.cursor) as T;
            case 'playlist.list':
              return { items: playlists, cursor: null } as T;
            case 'search.catalog': {
              const q = String(params.q ?? '').toLowerCase();
              return { items: library.filter((t) => t.label.toLowerCase().includes(q)), cursor: null } as T;
            }
            default:
              return fail('unknown_action', 'Unknown action');
          }
        }
        default:
          return Promise.reject(`command ${command} not found`);
      }
    },
    listen(handler: (event: string, payload: unknown) => void) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    emit,
    dispose() {
      if (timer) clearInterval(timer);
      handlers.clear();
    },
  };
  return backend;
}
