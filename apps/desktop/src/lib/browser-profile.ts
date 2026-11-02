/**
 * Browser panel profiles — the pure half.
 *
 * Rust (`commands/browser_profile.rs`) owns what a profile *is*: which data
 * store a webview is built on, and the validation of a project id. This module
 * only mirrors that validation so the UI can refuse a bad name before the
 * round trip, and turns untrusted persisted values back into a `TabProfile`.
 *
 * A profile only applies when a tab's webview is created; Rust refuses to
 * re-open an existing tab on another profile. "Change the profile" in the UI
 * is therefore always "open a new panel with the same URL on that profile".
 */

import type { TabProfile } from './commands';

/** `browser_profile.rs` `MAX_PROJECT_ID_LEN`. */
export const MAX_PROJECT_ID_LEN = 64;
/** `browser_profile.rs` `MAX_LABEL_LEN`. */
export const MAX_PROJECT_LABEL_LEN = 80;

const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const DEFAULT_PROFILE: TabProfile = { kind: 'default' };

/** `validate_project_id`, mirrored: the canonical (lowercase) id, or `null`. */
export function canonicalProjectId(raw: string): string | null {
  const id = raw.trim();
  if (!PROJECT_ID.test(id)) return null;
  return id.toLowerCase();
}

/**
 * A project id derived from what the user typed as a name: lowercase, every run
 * of characters Rust would refuse becomes `-`, trimmed to the length limit.
 * `null` when nothing usable is left (a name made only of symbols).
 */
export function projectIdFromName(name: string): string | null {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
    .slice(0, MAX_PROJECT_ID_LEN)
    .replace(/[-._]+$/, '');
  return canonicalProjectId(slug);
}

/** Is this the shared default jar (or no profile at all)? */
export function isDefaultProfile(p: TabProfile | null | undefined): boolean {
  return !p || p.kind === 'default';
}

/** Same jar? Project labels do not matter; ids compare canonically. */
export function sameProfile(a: TabProfile | null | undefined, b: TabProfile | null | undefined): boolean {
  const x = a ?? DEFAULT_PROFILE;
  const y = b ?? DEFAULT_PROFILE;
  if (x.kind !== y.kind) return false;
  if (x.kind === 'project' && y.kind === 'project') return canonicalProjectId(x.id) === canonicalProjectId(y.id);
  return true;
}

/**
 * A persisted or event-supplied value, back to a `TabProfile`. Anything
 * malformed is `undefined` (the default jar) rather than an error: a session
 * saved by a future build must not stop the panel from opening.
 */
export function parseTabProfile(raw: unknown): TabProfile | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { kind?: unknown; id?: unknown; label?: unknown };
  if (r.kind === 'ephemeral') return { kind: 'ephemeral' };
  if (r.kind === 'project' && typeof r.id === 'string') {
    const id = canonicalProjectId(r.id);
    if (!id) return undefined;
    const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, MAX_PROJECT_LABEL_LEN) : undefined;
    return label ? { kind: 'project', id, label } : { kind: 'project', id };
  }
  return undefined;
}

/** The text a project shows: its label, else its id. */
export function projectDisplayName(p: { id: string; label?: string }): string {
  return p.label?.trim() || p.id;
}

/**
 * The host a site-data clear applies to: http(s) pages only, as Rust's
 * `host_of`. `null` for anything else (about:, custom schemes, junk).
 */
export function webHostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname || null : null;
  } catch {
    return null;
  }
}
