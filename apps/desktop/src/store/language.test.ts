import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

/**
 * The store reads localStorage at import time, so every test imports it fresh
 * after installing a stub. `vi.resetModules()` guarantees a new module
 * instance (and therefore a new Solid signal) per case.
 */
function stubStorage(initial: Record<string, string> = {}, opts?: { throws?: boolean }) {
  const data = new Map(Object.entries(initial));
  const store = {
    getItem: vi.fn((k: string) => {
      if (opts?.throws) throw new DOMException('denied');
      return data.get(k) ?? null;
    }),
    setItem: vi.fn((k: string, v: string) => {
      if (opts?.throws) throw new DOMException('quota');
      data.set(k, v);
    }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  };
  vi.stubGlobal('localStorage', store);
  return { data, store };
}

async function freshStore() {
  vi.resetModules();
  return import('./language');
}

const LS_KEY = 'astral:voice-language';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('language store', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('defaults to English when nothing is stored', async () => {
    stubStorage();
    const { language, speechLang, defaultTtsVoice } = await freshStore();
    expect(language()).toBe('en');
    expect(speechLang()).toBe('en-US');
    expect(defaultTtsVoice()).toBe('en-US-AriaNeural');
  });

  it('restores a persisted language', async () => {
    stubStorage({ [LS_KEY]: 'es' });
    const { language, speechLang, voiceGreeting } = await freshStore();
    expect(language()).toBe('es');
    expect(speechLang()).toBe('es-ES');
    expect(voiceGreeting()).toContain('Astral');
  });

  it('falls back to English for an unknown stored value', async () => {
    stubStorage({ [LS_KEY]: 'klingon' });
    const { language } = await freshStore();
    expect(language()).toBe('en');
  });

  it('falls back to English when localStorage throws on read', async () => {
    stubStorage({}, { throws: true });
    const { language } = await freshStore();
    expect(language()).toBe('en');
  });

  it('persists a change and updates the derived voice values', async () => {
    const { data } = stubStorage();
    const { setLanguage, language, speechLang, defaultTtsVoice, voiceGreeting } = await freshStore();

    const englishGreeting = voiceGreeting();
    setLanguage('es');

    expect(language()).toBe('es');
    expect(data.get(LS_KEY)).toBe('es');
    expect(speechLang()).toBe('es-ES');
    expect(defaultTtsVoice()).toBe('es-ES-ElviraNeural');
    expect(voiceGreeting()).not.toBe(englishGreeting);
  });

  it('ignores an unsupported code passed to setLanguage', async () => {
    stubStorage({ [LS_KEY]: 'es' });
    const { setLanguage, language } = await freshStore();
    setLanguage('fr');
    expect(language()).toBe('en');
  });

  it('does not throw when localStorage rejects writes', async () => {
    stubStorage({}, { throws: true });
    const { setLanguage, language } = await freshStore();
    expect(() => setLanguage('es')).not.toThrow();
    expect(language()).toBe('es');
  });

  it('exposes English first so it is the default option in the picker', async () => {
    stubStorage();
    const { LANGUAGES, DEFAULT_LANGUAGE } = await freshStore();
    expect(LANGUAGES[0].code).toBe(DEFAULT_LANGUAGE);
    expect(DEFAULT_LANGUAGE).toBe('en');
  });

  it('gives every language a complete voice definition', async () => {
    stubStorage();
    const { LANGUAGES } = await freshStore();
    expect(LANGUAGES.length).toBeGreaterThanOrEqual(2);
    for (const lang of LANGUAGES) {
      // BCP-47 tag, an Edge voice for that same language, and a real greeting.
      expect(lang.speechLang).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
      expect(lang.ttsVoice.startsWith(`${lang.speechLang}-`)).toBe(true);
      expect(lang.greeting.trim().length).toBeGreaterThan(20);
      expect(lang.label.length).toBeGreaterThan(0);
      expect(lang.hint.length).toBeGreaterThan(0);
    }
    // Codes are unique — the picker keys on them.
    expect(new Set(LANGUAGES.map((l) => l.code)).size).toBe(LANGUAGES.length);
  });

  it('resolves definitions without touching the signal', async () => {
    stubStorage();
    const { languageDefFor, resolveLanguage } = await freshStore();
    expect(languageDefFor('es').ttsVoice).toBe('es-ES-ElviraNeural');
    expect(languageDefFor(null).code).toBe('en');
    expect(resolveLanguage(undefined)).toBe('en');
    expect(resolveLanguage('es')).toBe('es');
  });
});
