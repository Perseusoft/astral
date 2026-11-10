import { createSignal } from 'solid-js';
import en from './en';
import { language, setLanguage, type LanguageCode } from '../store/language';

/**
 * UI translation layer.
 *
 * There is exactly one source of truth for "what language is Astral in":
 * `store/language`. It is user-chosen, persisted, and defaults to English.
 * We deliberately do NOT sniff `navigator.language` — English is the product
 * default and Spanish is an explicit opt-in, so the UI never changes under
 * someone because of an OS setting they did not think about.
 */

export type Locale = LanguageCode;

/**
 * `en` is bundled: it is the default and the fallback for every miss. Other
 * locales are fetched on demand so the startup bundle carries one dictionary,
 * not two. `loaded` is a signal so `t()` re-runs once a dictionary arrives.
 */
const loaders: Partial<Record<Locale, () => Promise<{ default: Record<string, string> }>>> = {
  es: () => import('./es'),
};
const [loaded, setLoaded] = createSignal<Partial<Record<Locale, Record<string, string>>>>({ en });
const inflight = new Set<Locale>();

function ensureLocale(code: Locale): Promise<void> {
  const load = loaders[code];
  if (loaded()[code] !== undefined || inflight.has(code) || load === undefined) {
    return Promise.resolve();
  }
  inflight.add(code);
  return load()
    .then((m) => { setLoaded((prev) => ({ ...prev, [code]: m.default })); })
    .catch(() => { /* stay on the English fallback */ })
    .finally(() => { inflight.delete(code); });
}

/** Resolves once the dictionary for `code` is available (tests, preloading). */
export const loadLocale = ensureLocale;

// Start fetching the persisted locale at module load, before first paint.
void ensureLocale(language());

/** Reactive: the active UI locale, derived from the language setting. */
export const locale = (): Locale => language();

/**
 * Change the UI locale. Kept for call-site compatibility — it writes straight
 * through to the language store, which also drives speech and TTS.
 */
export function setLocale(next: Locale): void {
  void ensureLocale(next);
  setLanguage(next);
}

/** Translate a key, with optional interpolation: t('status.thinking', { query: 'videos' }) */
export function t(key: string, params?: Record<string, string>): string {
  const code = locale();
  void ensureLocale(code); // covers language changes made through `setLanguage` directly
  const dict: Record<string, string> | undefined = loaded()[code];
  let text = dict?.[key] ?? (en as Record<string, string>)[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, v);
    }
  }
  return text;
}

/**
 * Keys present in one dictionary but not the other.
 *
 * `t()` falls back to English on a miss, which makes a missing Spanish string
 * invisible at runtime — it just renders in English. This surfaces the gap.
 */
export function findMissingKeys(es: Record<string, string>): { missingInEs: string[]; missingInEn: string[] } {
  const enKeys = Object.keys(en);
  const esKeys = Object.keys(es);
  const enSet = new Set(enKeys);
  const esSet = new Set(esKeys);
  return {
    missingInEs: enKeys.filter((k) => !esSet.has(k)).sort(),
    missingInEn: esKeys.filter((k) => !enSet.has(k)).sort(),
  };
}

// Dev-only parity check. Never runs in a production build.
if (import.meta.env?.DEV) {
  void import('./es').then(({ default: es }) => {
    const { missingInEs, missingInEn } = findMissingKeys(es);
    if (missingInEs.length > 0) {
      console.warn(`[i18n] ${missingInEs.length} key(s) missing from es:`, missingInEs);
    }
    if (missingInEn.length > 0) {
      console.warn(`[i18n] ${missingInEn.length} key(s) missing from en:`, missingInEn);
    }
  });
}
