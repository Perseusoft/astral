/**
 * Translation and locale bridge for the renderer package.
 *
 * `packages/uadp-renderer` is type-checked and published standalone, so it
 * cannot import the desktop app's `i18n` module. The host app injects its
 * translator once at boot (`setRendererTranslator(t)`); components call `rt()`.
 *
 * The injected function is the app's `t()`, which reads the language signal, so
 * calling `rt()` inside JSX keeps the string reactive: switching language
 * re-renders the text with no extra plumbing here.
 *
 * Until a translator is registered `rt()` returns the key, which is exactly
 * what the app's own `t()` does on an unknown key — a visible, greppable miss
 * rather than a silent English string inside a Spanish UI.
 */

import { createSignal } from 'solid-js';

export type Translate = (key: string, params?: Record<string, string>) => string;

const fallback: Translate = (key, params) => {
  if (!params) return key;
  let text = key;
  for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, v);
  return text;
};

let translate: Translate = fallback;

/** Register the host app's translator. Call once, at app startup. */
export function setRendererTranslator(fn: Translate): void {
  translate = fn;
}

/** Translate a key through the host app's dictionary. */
export function rt(key: string, params?: Record<string, string>): string {
  return translate(key, params);
}

// ---------------------------------------------------------------------------
// Locale
// ---------------------------------------------------------------------------

/**
 * The locale every `Intl` / `toLocale*` call in this package formats for.
 *
 * Same reason as the translator: the package cannot import the app's language
 * store, so the host injects the tag once at boot and again whenever the user
 * changes language. It is a signal rather than a plain variable because these
 * calls happen inside JSX — a component that renders `12/03/2026` must become
 * `12 mar 2026` when the language does, without the panel being re-fetched.
 *
 * Nothing here converts or re-denominates anything. The locale decides how a
 * number, a date or an amount is *written* — digit grouping, decimal mark, month
 * names, symbol placement. The value, the timezone and the currency are the
 * service's data and are passed through untouched.
 */
const [locale, setLocale] = createSignal<string | undefined>(undefined);

/**
 * Register the host app's language tag (`'es'`, `'en-US'`, …). Call at startup
 * and on every language change.
 *
 * An empty or non-string value clears the injection rather than pinning a bogus
 * tag: `Intl` throws on a malformed one, and a crash inside a date cell is a
 * much worse failure than a date in the machine's locale.
 */
export function setRendererLocale(tag: string | null | undefined): void {
  const next = typeof tag === 'string' && tag.trim() ? tag.trim() : undefined;
  setLocale(next);
}

/**
 * The locale to format in, or `undefined` when nothing was injected.
 *
 * `undefined` is the deliberate fallback, not an oversight: it is what every
 * `Intl` API already means by "the host's own locale". Defaulting to a literal
 * `'en-US'` would be worse than the bug being fixed here — it would force
 * month/day order and `1,234.56` onto a machine configured for neither, which is
 * a claim about the user we have no basis for. Injecting is what makes it right;
 * not injecting leaves it exactly as good as the platform.
 */
export function rlocale(): string | undefined {
  return locale();
}

// ---------------------------------------------------------------------------
// Language names
// ---------------------------------------------------------------------------

/**
 * A language tag as a person reads it, in the language they are reading in:
 * `en` → "English" in an English UI, "inglés" in a Spanish one.
 *
 * `Intl.DisplayNames` already knows every tag in every locale, so this is not a
 * table anyone has to maintain or translate — and a hand-written one would be
 * wrong the moment a service declares a language neither dictionary
 * anticipated. When the platform cannot name a tag (or lacks the API) the tag
 * itself comes back: `es-419` is a poor label, but it is the truth, and a
 * sentence that needs a language reads better with an odd one than with a gap.
 */
export function rLanguageName(tag: string): string {
  if (!tag) return '';
  try {
    const names = new Intl.DisplayNames([rlocale() ?? 'en'], { type: 'language' });
    return names.of(tag) ?? tag;
  } catch {
    return tag;
  }
}
