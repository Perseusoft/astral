import { describe, expect, it } from 'vitest';
import { LANGUAGE_FLOOR, buildAcceptLanguage, negotiateLanguage, parseAcceptLanguage } from '../src/language';

/**
 * `buildAcceptLanguage` with the service's declared languages (§19.2).
 *
 * The declared-blind version had one real miss, and it was silent: a user asking
 * for `es` against a service that declares only `es-ES` matched nothing and got
 * the default, because matching does not widen on its own. The reverse miss also
 * exists — `es-ES` asked of a service that declares `es`. Both are the same
 * language and the user should get it, so the header carries the variants the
 * service itself declares.
 *
 * Kept in its own file, alongside the 50 tests of the settled module: this is the
 * one behaviour of that module that the client half changed, and it is the one
 * that has to stay identical to the Rust client's header.
 */

describe('buildAcceptLanguage with declared languages', () => {
  it('leaves the declared-blind behaviour exactly as it was', () => {
    expect(buildAcceptLanguage(['es-ES', 'es', 'en'])).toBe('es-ES, es;q=0.9, en;q=0.8');
    expect(buildAcceptLanguage(['en'])).toBe('en');
    expect(buildAcceptLanguage(['es'], [])).toBe('es');
  });

  it('narrows: asking for es where only es-ES exists', () => {
    expect(buildAcceptLanguage(['es'], ['en', 'es-ES'])).toBe('es, es-ES;q=0.9');
  });

  it('truncates: asking for es-ES where only es exists', () => {
    expect(buildAcceptLanguage(['es-ES'], ['es', 'en'])).toBe('es-ES, es;q=0.9');
  });

  it('never volunteers a language the user did not ask for', () => {
    // §19.2: sending `en;q=0.5` for a Spanish speaker who never said they read
    // English biases the answer the service gives back.
    expect(buildAcceptLanguage(['es'], ['en', 'de', 'fr'])).toBe('es');
  });

  it('keeps the user’s own tag first, at q=1, whatever the variants', () => {
    const header = buildAcceptLanguage(['es'], ['es-419', 'es-ES']);
    expect(header.startsWith('es,')).toBe(true);
    expect(header).toBe('es, es-419;q=0.9, es-ES;q=0.8');
    // A static service reads only the first tag (§19.10), so this order is the
    // difference between Spanish and English for that service.
    expect(parseAcceptLanguage(header)[0]).toBe('es');
  });

  it('stays inside the floor, dropping variants rather than exceeding it', () => {
    const header = buildAcceptLanguage(['es'], ['es-419', 'es-ES', 'es-MX', 'es-CL']);
    expect(header.split(',').length).toBe(LANGUAGE_FLOOR.accept_language_entries_max);
    expect(header).toBe('es, es-419;q=0.9, es-ES;q=0.8, es-MX;q=0.7');
  });

  it('emits no float and no wildcard', () => {
    const header = buildAcceptLanguage(['es', '*', 'en'], ['es-ES']);
    expect(header).toBe('es, es-ES;q=0.9, en;q=0.8');
    expect(header).not.toContain('*');
    expect(header).not.toMatch(/0\.\d\d/);
  });

  it('ignores a declared tag that is not a language tag at all', () => {
    expect(buildAcceptLanguage(['es'], ['es_ES', 'ES-es', 'español'])).toBe('es');
  });

  it('closes the miss end to end, against the same matcher the service uses', () => {
    const declared = ['es-ES'];
    // Before: the user's tag alone matches nothing the service has.
    expect(negotiateLanguage(['es'], declared, 'en')).toBe('en');
    // After: the header we actually send does match.
    const sent = parseAcceptLanguage(buildAcceptLanguage(['es'], declared));
    expect(negotiateLanguage(sent, declared, 'en')).toBe('es-ES');
  });
});
