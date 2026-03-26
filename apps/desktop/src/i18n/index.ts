import { createSignal } from 'solid-js';
import en from './en';
import es from './es';

export type Locale = 'en' | 'es';

const dictionaries: Record<Locale, Record<string, string>> = { en, es };

// Detect browser language, default to English
function detectLocale(): Locale {
  const lang = navigator.language?.slice(0, 2);
  return lang === 'es' ? 'es' : 'en';
}

const [locale, setLocale] = createSignal<Locale>(detectLocale());

/** Translate a key, with optional interpolation: t('status.thinking', { query: 'videos' }) */
export function t(key: string, params?: Record<string, string>): string {
  const dict = dictionaries[locale()];
  let text = dict[key] || dictionaries.en[key] || key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(`{${k}}`, v);
    }
  }
  return text;
}

export { locale, setLocale };
