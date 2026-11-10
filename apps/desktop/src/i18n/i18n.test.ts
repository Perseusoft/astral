import { beforeAll, describe, expect, it } from 'vitest';
import en from './en';
import es from './es';
import { findMissingKeys, loadLocale, t } from './index';
import { setLanguage } from '../store/language';

/**
 * The dictionaries are the product's contract with its Spanish users.
 *
 * `t()` falls back to English when a key is missing, which means a gap does
 * not throw, does not warn in production, and does not look broken — it just
 * quietly renders English inside a Spanish UI. These tests are what stop that
 * from happening silently.
 */
describe('i18n dictionaries', () => {
  it('en and es have identical key sets', () => {
    const { missingInEs, missingInEn } = findMissingKeys(es);
    expect(missingInEs, `keys missing from es.ts: ${missingInEs.join(', ')}`).toEqual([]);
    expect(missingInEn, `keys missing from en.ts: ${missingInEn.join(', ')}`).toEqual([]);
  });

  it('has no empty strings', () => {
    for (const [dict, name] of [[en, 'en'], [es, 'es']] as const) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim(), `${name}.${key} is empty`).not.toBe('');
      }
    }
  });

  it('carries the same interpolation placeholders in both languages', () => {
    const placeholders = (s: string) => (s.match(/\{[a-z_]+\}/g) ?? []).sort();
    for (const key of Object.keys(en)) {
      expect(placeholders(es[key]), `placeholder mismatch on "${key}"`).toEqual(
        placeholders(en[key]),
      );
    }
  });
});

describe('t()', () => {
  beforeAll(async () => {
    await loadLocale('es');
  });

  it('follows the language setting', () => {
    setLanguage('en');
    expect(t('common.cancel')).toBe('Cancel');
    setLanguage('es');
    expect(t('common.cancel')).toBe('Cancelar');
    setLanguage('en');
  });

  it('interpolates named params', () => {
    setLanguage('en');
    expect(t('input.selection.count', { count: '3' })).toBe('3 selected');
    setLanguage('es');
    expect(t('input.selection.count', { count: '3' })).toBe('3 seleccionados');
    setLanguage('en');
  });

  it('returns the key itself when it is unknown', () => {
    expect(t('nope.not.a.key')).toBe('nope.not.a.key');
  });
});
