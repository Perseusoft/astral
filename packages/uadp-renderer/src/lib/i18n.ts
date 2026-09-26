/**
 * Translation bridge for the renderer package.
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
