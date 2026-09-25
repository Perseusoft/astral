import { createSignal } from 'solid-js';

/**
 * Voice language preference.
 *
 * Scope is deliberately narrow: this drives what Astral LISTENS for (the
 * BCP-47 tag handed to SpeechRecognition), what it SPEAKS (the default Edge
 * TTS voice) and the greeting said when talk mode starts. It does NOT
 * translate the UI — the UI dictionary lives in `src/i18n` and is still
 * auto-detected from the OS locale.
 *
 * Adding a third language is a data change: append one entry to `LANGUAGES`.
 * Every consumer reads the table, nobody branches on the code.
 */

export type LanguageCode = 'en' | 'es';

export interface LanguageDef {
  code: LanguageCode;
  /** Name in its own language, for the settings picker. */
  label: string;
  /** Compact tag for tight UI (buttons, chips). */
  short: string;
  /** BCP-47 tag for `SpeechRecognition.lang`. */
  speechLang: string;
  /** Default Edge TTS voice, used when the user has not picked one explicitly. */
  ttsVoice: string;
  /** Spoken greeting when talk mode is switched on. */
  greeting: string;
  /** One-line description for the settings row. */
  hint: string;
}

export const LANGUAGES: readonly LanguageDef[] = [
  {
    code: 'en',
    label: 'English',
    short: 'EN',
    speechLang: 'en-US',
    ttsVoice: 'en-US-AriaNeural',
    greeting:
      "Hi, I'm Astral. I can search your services, pull up news, music or video, and browse for you. What do you want to do?",
    hint: 'Listens and replies in English.',
  },
  {
    code: 'es',
    label: 'Español',
    short: 'ES',
    speechLang: 'es-ES',
    ttsVoice: 'es-ES-ElviraNeural',
    greeting:
      'Hola, soy Astral. Puedo buscar en tus servicios, mostrarte noticias, música o vídeos, y navegar por ti. ¿Qué quieres hacer?',
    hint: 'Escucha y responde en español.',
  },
];

/** English is the default; Spanish is opt-in. */
export const DEFAULT_LANGUAGE: LanguageCode = 'en';

const LS_KEY = 'astral:voice-language';

/** Look up a language definition, falling back to the default for unknown codes. */
export function languageDefFor(code: string | null | undefined): LanguageDef {
  return (
    LANGUAGES.find((l) => l.code === code) ??
    LANGUAGES.find((l) => l.code === DEFAULT_LANGUAGE) ??
    LANGUAGES[0]
  );
}

/** Narrow an arbitrary string to a supported code, or the default. */
export function resolveLanguage(code: string | null | undefined): LanguageCode {
  return languageDefFor(code).code;
}

function readLocalStorage(): LanguageCode {
  try {
    return resolveLanguage(localStorage.getItem(LS_KEY));
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

function writeLocalStorage(code: LanguageCode): void {
  try {
    localStorage.setItem(LS_KEY, code);
  } catch {}
}

const [language, setLanguageSignal] = createSignal<LanguageCode>(readLocalStorage());

export function setLanguage(code: string): void {
  const next = resolveLanguage(code);
  setLanguageSignal(next);
  writeLocalStorage(next);
}

/** Reactive: the full definition for the active language. */
export const languageDef = (): LanguageDef => languageDefFor(language());
/** Reactive: BCP-47 tag for speech recognition, e.g. `en-US`. */
export const speechLang = (): string => languageDef().speechLang;
/** Reactive: default Edge TTS voice for the active language. */
export const defaultTtsVoice = (): string => languageDef().ttsVoice;
/** Reactive: the greeting spoken when talk mode starts. */
export const voiceGreeting = (): string => languageDef().greeting;

export { language };
