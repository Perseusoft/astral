/**
 * The `generic` plugin floor (docs/Astral_Plugins.md §6.7): every callable
 * endpoint Rust lists becomes a form (no fields when it declares no
 * `body_params`). Rust says whether it may run (`granted`) and whether it is a
 * persistent write to confirm first (`confirm`); nothing here guesses either.
 *
 * `body_params` is the manifest's terse type language (SDK §4):
 *
 *   "string" | "number" | "boolean"   — a value, required
 *   "string?" | "number?" | …         — the same, optional
 *   "pdf|html"                        — one of these words (a select)
 *   "pdf|html?"                       — one of these words, optional
 *
 * Anything else is read as free text, which is what the plugin will validate
 * anyway (it answers `422 invalid_params`). Pure functions, so the form logic
 * is tested without a DOM.
 */

import type { PluginEndpoint, PluginSummary } from './commands';

export type GenericFieldKind = 'text' | 'number' | 'boolean' | 'choice';

export interface GenericField {
  name: string;
  kind: GenericFieldKind;
  required: boolean;
  /** For `choice`. */
  options: string[];
}

export interface GenericForm {
  /** What `plugin_action` is called with. */
  action: string;
  method: string;
  /** Plugin text, drawn as text. */
  description: string | null;
  scope: string | null;
  /** Every scope it needs (shown when not granted). */
  scopes: string[];
  /** Rust's `endpoints[].granted`: all of `scopes` are held. */
  granted: boolean;
  /** Rust's `endpoints[].confirm`: a persistent write, confirmed before it runs (§6.7). */
  confirm: boolean;
  fields: GenericField[];
}

/** Parse one `body_params` value. */
export function parseParamType(name: string, spec: string): GenericField {
  let s = spec.trim();
  let required = true;
  if (s.endsWith('?')) {
    required = false;
    s = s.slice(0, -1).trim();
  }
  const lower = s.toLowerCase();
  if (lower === 'number' || lower === 'integer' || lower === 'int' || lower === 'float') {
    return { name, kind: 'number', required, options: [] };
  }
  if (lower === 'boolean' || lower === 'bool') return { name, kind: 'boolean', required, options: [] };
  if (s.includes('|')) {
    const options = s.split('|').map((o) => o.trim()).filter((o) => o.length > 0 && o.length <= 80);
    if (options.length >= 2) return { name, kind: 'choice', required, options: options.slice(0, 50) };
  }
  return { name, kind: 'text', required, options: [] };
}

/** The forms for a plugin: each endpoint Rust lists whose action is callable (in `actions`). */
export function genericForms(summary: Pick<PluginSummary, 'endpoints' | 'actions'>): GenericForm[] {
  const callable = new Set(summary.actions);
  return summary.endpoints.filter((ep) => callable.has(ep.action)).map(formOf);
}

function formOf(ep: PluginEndpoint): GenericForm {
  const fields: GenericField[] = [];
  for (const [name, spec] of Object.entries(ep.bodyParams ?? {})) {
    // The terse type language is a string; anything else is free text the plugin validates.
    fields.push(parseParamType(name, typeof spec === 'string' ? spec : 'string?'));
  }
  return {
    action: ep.action,
    method: ep.method,
    description: ep.description,
    scope: ep.scope,
    scopes: ep.scopes,
    granted: ep.granted,
    confirm: ep.confirm,
    fields,
  };
}

export type FormValues = Record<string, string | boolean>;

export type BuildResult =
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; missing: string[]; invalid: string[] };

/**
 * Form values → `params`. Empty optional fields are left out; required ones
 * missing, numbers that are not numbers and words outside a choice are
 * reported by name.
 */
export function buildParams(form: GenericForm, values: FormValues): BuildResult {
  const params: Record<string, unknown> = {};
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const f of form.fields) {
    const v = values[f.name];
    if (f.kind === 'boolean') {
      if (typeof v === 'boolean') params[f.name] = v;
      else if (f.required) params[f.name] = false;
      continue;
    }
    const text = typeof v === 'string' ? v.trim() : '';
    if (!text) {
      if (f.required) missing.push(f.name);
      continue;
    }
    if (f.kind === 'number') {
      const n = Number(text);
      if (!Number.isFinite(n)) invalid.push(f.name);
      else params[f.name] = n;
      continue;
    }
    if (f.kind === 'choice' && !f.options.includes(text)) {
      invalid.push(f.name);
      continue;
    }
    params[f.name] = text;
  }
  return missing.length || invalid.length ? { ok: false, missing, invalid } : { ok: true, params };
}

/** What a `plugin_action` answer renders as: a list of UADP objects, one object, or nothing drawable. */
export function resultObjects(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result.filter(isUadpObject).slice(0, 200);
  if (result && typeof result === 'object') {
    const r = result as Record<string, unknown>;
    if (Array.isArray(r.items)) return r.items.filter(isUadpObject).slice(0, 200);
    if (isUadpObject(r)) return [r];
  }
  return [];
}

function isUadpObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Record<string, unknown>).uadp_type === 'string';
}
