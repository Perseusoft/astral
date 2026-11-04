/**
 * The plugin type registry, Astral's side (docs/Astral_Plugins.md §6.1).
 *
 * A plugin declares `plugin.type`; the type is a **profile**: which scopes the
 * pairing dialog ticks by default, which it offers unticked (persistent
 * writes), what the canonical state is, and which UI Astral mounts. This file
 * is the frontend's copy of the columns the UI needs. Rust's copy
 * (`crates/astral-plugins/src/types/`) is the one that enforces anything; a
 * drift here costs a default checkbox, never a permission.
 *
 * Also here: reading a `PluginSummary` that came over IPC into one shape the
 * components can trust (`normalizeSummary`), and the "can this control be
 * pressed" rule that joins the manifest, the granted scopes and the state.
 */

import type { PluginEndpoint, PluginGap, PluginStatus, PluginSummary, PluginTypeId } from './commands';
import { readMusicPlayer, type MusicControl, type MusicPlayerView } from '@astral/uadp-renderer';

export interface PluginTypeProfile {
  id: PluginTypeId;
  /** i18n key of the badge ("Música"). */
  labelKey: string;
  /** Ticked by default in the pairing dialog. */
  defaultScopes: readonly string[];
  /** Offered, unticked: persistent writes and elevated reads. */
  optionalScopes: readonly string[];
  /** Name of the SSE event carrying the canonical state, `null` for `generic`. */
  stateEvent: string | null;
  /** The topbar shows a now-playing pill for this type. */
  nowPlaying: boolean;
  /** Actions without which the plugin is not this type (Rust demotes it to `generic`). */
  requiredActions: readonly string[];
}

export const PLUGIN_TYPES: Record<PluginTypeId, PluginTypeProfile> = {
  music: {
    id: 'music',
    labelKey: 'plugins.type.music',
    defaultScopes: ['player:read', 'player:control', 'queue:write', 'library:read'],
    optionalScopes: ['library:write'],
    stateEvent: 'playback_state',
    nowPlaying: true,
    requiredActions: ['playback.state', 'playback.control'],
  },
  video: {
    id: 'video',
    labelKey: 'plugins.type.video',
    defaultScopes: ['player:read', 'player:control', 'library:read'],
    optionalScopes: [],
    stateEvent: 'playback_state',
    nowPlaying: true,
    requiredActions: ['playback.state', 'playback.control'],
  },
  tasks: {
    id: 'tasks',
    labelKey: 'plugins.type.tasks',
    defaultScopes: ['tasks:read'],
    optionalScopes: ['tasks:write'],
    stateEvent: 'tasks_changed',
    nowPlaying: false,
    requiredActions: ['tasks.list'],
  },
  notes: {
    id: 'notes',
    labelKey: 'plugins.type.notes',
    defaultScopes: ['notes:read'],
    optionalScopes: ['notes:write'],
    stateEvent: 'notes_changed',
    nowPlaying: false,
    requiredActions: ['notes.list', 'notes.get'],
  },
  messaging: {
    id: 'messaging',
    labelKey: 'plugins.type.messaging',
    defaultScopes: ['inbox:read'],
    optionalScopes: ['dm:read', 'message:send'],
    stateEvent: 'inbox_changed',
    nowPlaying: false,
    requiredActions: ['inbox.list', 'conversation.get'],
  },
  generic: {
    id: 'generic',
    labelKey: 'plugins.type.generic',
    defaultScopes: [],
    optionalScopes: [],
    stateEvent: null,
    nowPlaying: false,
    requiredActions: [],
  },
};

/** A raw `plugin.type` as a known type. Unknown → `generic` (§6.7). */
export function pluginTypeOf(raw: unknown): PluginTypeId {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(PLUGIN_TYPES, raw)
    ? (raw as PluginTypeId)
    : 'generic';
}

export function profileOf(raw: unknown): PluginTypeProfile {
  return PLUGIN_TYPES[pluginTypeOf(raw)];
}

/* ── Scopes ─────────────────────────────────────────────────────────────── */

const SCOPE_RE = /^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$/;

/** A scope string is `area:verb`, lowercase. Anything else is dropped from the dialog. */
export function isScope(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 64 && SCOPE_RE.test(v);
}

/** Persistent writes and sends: never ticked by default, whatever the type. */
export function isWriteScope(scope: string): boolean {
  const verb = scope.slice(scope.indexOf(':') + 1);
  return verb === 'write' || verb === 'send' || verb === 'delete';
}

/** i18n key of a known scope's sentence, `null` for one this build cannot describe. */
export function scopeLabelKey(scope: string): string | null {
  return KNOWN_SCOPES.has(scope) ? `plugins.scope.${scope.replace(':', '_')}` : null;
}

const KNOWN_SCOPES = new Set([
  'player:read',
  'player:control',
  'queue:write',
  'library:read',
  'library:write',
  'tasks:read',
  'tasks:write',
  'notes:read',
  'notes:write',
  'inbox:read',
  'dm:read',
  'message:send',
]);

export interface ScopeChoice {
  scope: string;
  /** Ticked when the dialog opens. */
  checked: boolean;
  /** A persistent write or an elevated read: shown with a warning tone. */
  sensitive: boolean;
}

/**
 * The pairing dialog's checkboxes: what the plugin offers (`offeredScopes`),
 * ticked as Rust says (`defaultScopes`, §6.1 ∩ offered; in `generic`, all).
 * Rust's lists win; the type's profile is only the fallback when a summary
 * carries none (an older build), and then a scope the profile does not know
 * is ticked only when it reads. Optional scopes and writes are flagged.
 */
export function scopeChoices(
  summary: Pick<PluginSummary, 'type' | 'offeredScopes'> & Partial<Pick<PluginSummary, 'defaultScopes'>>,
): ScopeChoice[] {
  const profile = profileOf(summary.type);
  const offered = Array.isArray(summary.offeredScopes) && summary.offeredScopes.length > 0
    ? summary.offeredScopes.filter(isScope)
    : [...profile.defaultScopes, ...profile.optionalScopes];
  const fromRust = Array.isArray(summary.defaultScopes) && summary.defaultScopes.length > 0
    ? new Set(summary.defaultScopes)
    : null;
  const seen = new Set<string>();
  const out: ScopeChoice[] = [];
  for (const scope of offered) {
    if (seen.has(scope)) continue;
    seen.add(scope);
    const optional = profile.optionalScopes.includes(scope);
    const write = isWriteScope(scope);
    const checked = fromRust
      ? fromRust.has(scope)
      : profile.defaultScopes.includes(scope) ? true : !optional && !write;
    out.push({ scope, checked, sensitive: optional || write });
  }
  return out;
}

/* ── Summaries ──────────────────────────────────────────────────────────── */

const STATUSES: readonly PluginStatus[] = ['absent', 'discovered', 'pairing', 'connected', 'unauthorized', 'unreachable'];

export function isPluginStatus(v: unknown): v is PluginStatus {
  return typeof v === 'string' && (STATUSES as readonly string[]).includes(v);
}

const strings = (v: unknown, max = 200): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= max) : [];

const str = (v: unknown, max = 200): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? (t.length > max ? `${t.slice(0, max - 1)}…` : t) : null;
};

function readGap(raw: unknown): PluginGap | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const kind = str(g.kind, 60);
  const action = str(g.action, 100);
  if (!kind && !action) return null;
  return { kind: kind ?? 'missing_optional', action, required: g.required === true, message: str(g.message, 400) };
}

function readEndpoint(raw: unknown, scopes: readonly string[]): PluginEndpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  // Rust does not list deprecated endpoints; a row that says so is not callable.
  if (e.deprecated === true) return null;
  const path = str(e.path, 300);
  const action = str(e.action, 100);
  if (!path || !action) return null;
  const method = (str(e.method, 10) ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  const params = e.bodyParams as unknown;
  let bodyParams: Record<string, unknown> | null = null;
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    bodyParams = {};
    for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
      if (/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)) bodyParams[k] = typeof v === 'string' ? v.slice(0, 200) : v;
    }
  }
  const scope = str(e.scope, 64);
  const required = Array.isArray(e.scopes) ? strings(e.scopes, 64) : scope ? [scope] : [];
  return {
    action,
    path,
    method,
    scope,
    scopes: required,
    // Rust computes it; only an older summary without it falls back to the held scopes.
    granted: typeof e.granted === 'boolean' ? e.granted : required.every((sc) => scopes.includes(sc)),
    // Same: Rust says which writes persist; without it, every POST confirms.
    confirm: typeof e.confirm === 'boolean' ? e.confirm : method === 'POST',
    description: str(e.description, 400),
    bodyParams,
  };
}

/** The one shape the UI reads, whatever Rust (or a newer Rust) sent. `null` when unusable. */
export function normalizeSummary(raw: unknown): PluginSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 100);
  if (!id) return null;
  const accent = typeof r.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.accent) ? r.accent : null;
  const status = isPluginStatus(r.status) ? r.status : 'discovered';
  const scopes = strings(r.scopes, 64);
  const pairedAt = typeof r.pairedAt === 'number' && Number.isFinite(r.pairedAt) ? r.pairedAt : null;
  const type = typeof r.type === 'string' ? r.type : 'generic';
  const paired = typeof r.paired === 'boolean'
    ? r.paired
    : pairedAt !== null || status === 'connected' || status === 'unauthorized';
  return {
    id,
    name: str(r.name, 80) ?? id,
    type,
    declaredType: typeof r.declaredType === 'string' ? r.declaredType : type,
    version: str(r.version, 40),
    status,
    paired,
    scopes,
    offeredScopes: strings(r.offeredScopes, 64),
    defaultScopes: strings(r.defaultScopes, 64),
    actions: strings(r.actions, 100),
    endpoints: (Array.isArray(r.endpoints) ? r.endpoints : [])
      .map((e) => readEndpoint(e, scopes))
      .filter((e): e is PluginEndpoint => e !== null),
    gaps: (Array.isArray(r.gaps) ? r.gaps : []).map(readGap).filter((g): g is PluginGap => g !== null),
    pairedAt,
    canLaunch: r.canLaunch === true,
    options: r.options && typeof r.options === 'object' && !Array.isArray(r.options) ? (r.options as Record<string, unknown>) : {},
    accent,
    message: str(r.message, 400),
  };
}

/** The gaps a user can read as "not supported": the ones that name an action. */
export function gapsOf(summary: PluginSummary): Array<PluginGap & { action: string }> {
  return summary.gaps.filter((g): g is PluginGap & { action: string } => typeof g.action === 'string' && g.action.length > 0);
}

/** Whether this plugin has been paired (a token exists, valid or not). */
export function isPaired(summary: PluginSummary): boolean {
  return summary.paired;
}

/** "Open <app>" is offered when absent and Rust knows a verified executable. */
export function canLaunch(summary: PluginSummary): boolean {
  return summary.status === 'absent' && summary.canLaunch;
}

/** The status the user reads. `unauthorized`/`unreachable` are the "error" tone. */
export type StatusTone = 'muted' | 'info' | 'ok' | 'error';

export function statusTone(status: PluginStatus): StatusTone {
  switch (status) {
    case 'connected':
      return 'ok';
    case 'discovered':
    case 'pairing':
      return 'info';
    case 'unauthorized':
    case 'unreachable':
      return 'error';
    case 'absent':
      return 'muted';
  }
}

export function statusLabelKey(status: PluginStatus): string {
  return `plugins.status.${status}`;
}

/* ── Controls ───────────────────────────────────────────────────────────── */

/** The playback state of a music/video plugin, read; `null` when there is none. */
export function playbackView(state: unknown): MusicPlayerView | null {
  return readMusicPlayer(state);
}

/** The endpoint Rust lists for a callable action, if any. */
export function endpointFor(summary: PluginSummary, action: string): PluginEndpoint | null {
  return summary.endpoints.find((e) => e.action === action) ?? null;
}

/**
 * Can this control be pressed for this plugin? Joins three facts:
 *  - `playback.control` is callable (`canRun`: listed, and Rust says its
 *    scopes are `granted`);
 *  - the type has the control (video has no shuffle/repeat);
 *  - the state says the app can do it now (`capabilities`, something loaded).
 * The state part is the renderer's `stateAllows`; this is the host part.
 */
export function hostSupports(summary: PluginSummary, control: MusicControl): boolean {
  if (!canRun(summary, 'playback.control', 'player:control')) return false;
  if (pluginTypeOf(summary.type) === 'video' && (control === 'shuffle' || control === 'repeat')) return false;
  return true;
}

/**
 * Whether a callable action can run now: connected, listed in `actions`, and
 * its endpoint's scopes `granted` (Rust's answer, which includes the profile's
 * scopes). `scope` is only the fallback when Rust listed no endpoint for it.
 */
export function canRun(summary: PluginSummary, action: string, scope?: string): boolean {
  if (summary.status !== 'connected') return false;
  if (!summary.actions.includes(action)) return false;
  const ep = endpointFor(summary, action);
  if (ep) return ep.granted;
  return scope ? summary.scopes.includes(scope) : true;
}

/* ── Errors ─────────────────────────────────────────────────────────────── */

/**
 * Error codes a rejection can carry: the plugin's own (SDK §7.1) and Astral's
 * (`commands/plugins.rs`). The UI words a few itself; the rest show `message`,
 * which Rust writes for the user.
 */
export const KNOWN_ERROR_CODES = [
  'code_invalid',
  'pairing_expired',
  'pairing_in_progress',
  'pairing_disabled',
  'token_invalid',
  'scope_missing',
  'invalid_state',
  'unknown_action',
  'invalid_params',
  'rate_limited',
  'busy',
  'not_found',
  // Astral's own.
  'unknown_plugin',
  'not_running',
  'not_paired',
  'contract',
  'unsupported_protocol',
  'pairing',
  'unreachable',
  'storage',
  'launch',
  'forbidden',
] as const;

export type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number];

export interface PluginError {
  /** A known SDK code, when one could be read. */
  code: KnownErrorCode | null;
  /** The plugin's (or Rust's) sentence, plain text. */
  message: string;
  attemptsLeft: number | null;
  /** `429 rate_limited` (SDK C2): how long to wait before asking again. */
  retryAfterMs: number | null;
  /** `scope_missing`: the scope the action needed. */
  needed?: string | null;
}

/**
 * Read a rejected `invoke`. Rust's plugin commands reject with a string that
 * is a JSON object in the SDK §7.1 shape
 * (`{"error":"code_invalid","message":"…","attempts_left":2}`, plus `needed`
 * and `retry_after_ms`). A plain sentence (another command, a Tauri ACL
 * refusal) is read for a code it names and otherwise shown as is.
 */
export function readPluginError(e: unknown): PluginError {
  let text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  let code: KnownErrorCode | null = null;
  let attemptsLeft: number | null = null;
  let retryAfterMs: number | null = null;
  let needed: string | null = null;
  if (!text && e && typeof e === 'object') text = JSON.stringify(e);
  let body: Record<string, unknown> | null = null;
  if (e && typeof e === 'object' && !(e instanceof Error)) body = e as Record<string, unknown>;
  else {
    const at = text.indexOf('{');
    if (at >= 0) {
      try {
        const parsed: unknown = JSON.parse(text.slice(at));
        if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
      } catch {
        /* not JSON */
      }
    }
  }
  if (body) {
    if (typeof body.error === 'string' && (KNOWN_ERROR_CODES as readonly string[]).includes(body.error)) {
      code = body.error as KnownErrorCode;
    }
    const left = body.attempts_left ?? body.attemptsLeft;
    if (typeof left === 'number' && Number.isFinite(left)) attemptsLeft = left;
    const retry = body.retry_after_ms ?? body.retryAfterMs;
    if (typeof retry === 'number' && Number.isFinite(retry) && retry > 0) retryAfterMs = Math.min(retry, 10 * 60_000);
    if (typeof body.needed === 'string' && isScope(body.needed)) needed = body.needed;
    if (typeof body.message === 'string' && body.message.trim()) text = body.message;
  }
  if (!code) code = KNOWN_ERROR_CODES.find((c) => text.includes(c)) ?? null;
  const message = text.trim().slice(0, 400);
  return { code, message, attemptsLeft, retryAfterMs, needed };
}
