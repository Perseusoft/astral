/**
 * There is one BYOK provider table, and this is the test that keeps it one.
 *
 * The array used to live inside `ByokSettings.tsx`, which was correct while
 * exactly one screen listed providers. The Conectores menu is the second
 * reader, and the cheap move — copy the ten rows — produces the defect
 * `components/video/embed-providers.ts` was written to prevent, one layer up:
 * two lists of the same providers, drifting the moment anyone adds an
 * eleventh, and drifting *quietly*, because a menu missing a provider looks
 * exactly like a menu.
 *
 * So one of these tests is structural: it reads `ByokSettings.tsx` and asserts
 * the table did not grow back there. That is the only way to catch a
 * re-paste — no behavioural test can see it, because both copies would be
 * right on the day it happens.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import en from '../i18n/en';
import es from '../i18n/es';
import { BYOK_PROVIDERS, byokProvider } from './byok-providers';
import type { ByokProvider } from './commands';

const here = dirname(fileURLToPath(import.meta.url));
const settings = readFileSync(join(here, '../components/settings/ByokSettings.tsx'), 'utf8');

describe('the table', () => {
  it('holds the ten providers the IPC alphabet allows', () => {
    expect(BYOK_PROVIDERS).toHaveLength(10);
    expect(BYOK_PROVIDERS.map((p) => p.id)).toEqual([
      'groq',
      'cerebras',
      'gemini',
      'openai',
      'mistral',
      'deepseek',
      'xai',
      'openrouter',
      'anthropic',
      'nvidia',
    ]);
  });

  /**
   * The ids are the alphabet Rust's `byok_llm_complete` matches on. A row whose
   * id is not in the `ByokProvider` union cannot be sent anywhere, and the
   * compiler is what proves it — this assignment is the proof, and it fails to
   * type-check rather than fails at runtime.
   */
  it('types every id as a ByokProvider', () => {
    const ids: ByokProvider[] = BYOK_PROVIDERS.map((p) => p.id);
    expect(ids).toHaveLength(BYOK_PROVIDERS.length);
  });

  it('has no duplicate ids', () => {
    const ids = BYOK_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('describes every provider in both languages', () => {
    for (const provider of BYOK_PROVIDERS) {
      expect(en[provider.descKey], `en is missing ${provider.descKey}`).toBeTruthy();
      expect(es[provider.descKey], `es is missing ${provider.descKey}`).toBeTruthy();
    }
  });

  it('gives every provider a docs URL and a test model', () => {
    for (const provider of BYOK_PROVIDERS) {
      expect(provider.docsUrl, provider.id).toMatch(/^https:\/\//);
      expect(provider.defaultModel.trim(), provider.id).not.toBe('');
    }
  });

  /**
   * Brand names, never translated. A translated brand is a brand the user
   * cannot search for.
   */
  it('names brands, not keys', () => {
    expect(byokProvider('openrouter')?.name).toBe('OpenRouter');
    expect(byokProvider('nvidia')?.name).toBe('NVIDIA NIM');
    expect(byokProvider('nope')).toBeNull();
  });

  /**
   * Nothing in this module may hold a key. Keys are write-only from TypeScript
   * — `byokLlmHasKey` returns a boolean and there is no command that returns
   * one — and a field here that held one would be a key in a module that gets
   * imported by two screens.
   */
  it('holds no key material', () => {
    const source = readFileSync(join(here, 'byok-providers.ts'), 'utf8');
    const body = source
      .replace(/\/\*[\s\S]*?\*\//g, '') // prose, which talks about keys on purpose
      // The docs URLs are where a provider's own key page lives, so several of
      // them legitimately contain the word — `…/app/apikey`, `…/api-keys`.
      // They are addresses, not secrets, and are stripped before the check so
      // the check can be about fields.
      .replace(/'https?:\/\/[^']*'/g, "''");
    // No field named like a credential, and no literal long enough to be one.
    expect(body).not.toMatch(/\b(apiKey|api_key|secret|token|bearer)\b/i);
    expect(body).not.toMatch(/sk-[A-Za-z0-9_-]{10,}/);
  });
});

describe('the settings panel reads it rather than keeping its own', () => {
  it('imports the shared table', () => {
    expect(settings).toMatch(/from '\.\.\/\.\.\/lib\/byok-providers'/);
  });

  /**
   * The re-paste guard. Each of these brand names appeared in the old inline
   * array; none of them should appear in the component now, because the
   * component no longer knows which providers exist.
   */
  it('no longer writes the provider rows down', () => {
    const body = settings
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      // `OpenRouterModelPicker` is a component, not a table row: the panel
      // shows an extra picker for that one provider and is allowed to name it.
      .replace(/OpenRouterModelPicker/g, 'ExtraPicker');
    // Brands that could only be here as part of a pasted table.
    for (const brand of ['Cerebras', 'OpenRouter', 'NVIDIA NIM', 'DeepSeek', 'Mistral']) {
      expect(body, `${brand} is written into ByokSettings again`).not.toContain(brand);
    }
    // And the shapes a re-paste would take.
    expect(body).not.toMatch(/descKey:\s*'byok\.provider\./);
    expect(body).not.toMatch(/const PROVIDERS\s*[:=]/);
    expect(body).not.toMatch(/defaultModel:\s*'/);
  });
});
