import en from './en';
import es from './es';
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

const dictionaries: Record<Locale, Record<string, string>> = { en, es };

/** Reactive: the active UI locale, derived from the language setting. */
export const locale = (): Locale => language();

/**
 * Change the UI locale. Kept for call-site compatibility — it writes straight
 * through to the language store, which also drives speech and TTS.
 */
export function setLocale(next: Locale): void {
  setLanguage(next);
}

/** Translate a key, with optional interpolation: t('status.thinking', { query: 'videos' }) */
export function t(key: string, params?: Record<string, string>): string {
  const dict = dictionaries[locale()];
  let text = dict?.[key] ?? dictionaries.en[key] ?? key;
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
export function findMissingKeys(): { missingInEs: string[]; missingInEn: string[] } {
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
  const { missingInEs, missingInEn } = findMissingKeys();
  if (missingInEs.length > 0) {
    console.warn(`[i18n] ${missingInEs.length} key(s) missing from es:`, missingInEs);
  }
  if (missingInEn.length > 0) {
    console.warn(`[i18n] ${missingInEn.length} key(s) missing from en:`, missingInEn);
  }
}
