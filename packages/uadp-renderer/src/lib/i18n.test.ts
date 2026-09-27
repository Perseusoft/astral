import { afterEach, describe, expect, it } from 'vitest';
import { rlocale, setRendererLocale } from './i18n';
import { formatMoney, formatValue } from '../components/FieldRenderer';

afterEach(() => setRendererLocale(undefined));

describe('the injected locale', () => {
  it('is undefined until the host injects one', () => {
    expect(rlocale()).toBeUndefined();
  });

  it('takes the host tag and gives it back', () => {
    setRendererLocale('es');
    expect(rlocale()).toBe('es');
  });

  it('clears rather than pins a bogus tag', () => {
    // `Intl` throws on a malformed tag, and a throw inside a date cell takes the
    // panel with it. Blank, whitespace and null all mean "nothing was injected".
    setRendererLocale('es');
    setRendererLocale('   ');
    expect(rlocale()).toBeUndefined();
    setRendererLocale('es');
    setRendererLocale(null);
    expect(rlocale()).toBeUndefined();
  });
});

describe('what the locale is allowed to change', () => {
  it('writes the same amount differently, and never a different amount', () => {
    const money = { value: 1234.5, currency: 'EUR' };

    setRendererLocale('en-US');
    const english = formatMoney(money);
    setRendererLocale('es-ES');
    const spanish = formatMoney(money);

    // Presentation moves: grouping, decimal mark, symbol placement.
    expect(english).not.toBe(spanish);
    // The amount does not. Both must still read 1234.5 once the formatting is
    // stripped, and both must still be euros: localising a price is not licence
    // to convert it or to re-denominate it in the reader's currency.
    for (const rendered of [english, spanish]) {
      expect(rendered).toContain('€');
      expect(rendered.replace(/[^\d]/g, '')).toBe('123450');
    }
  });

  it('localises a bare number without inventing a currency', () => {
    // A money field with no declared currency gets the number localised and
    // nothing else. Astral adding `$` here would be the client stating a
    // denomination the service never did.
    setRendererLocale('es-ES');
    const rendered = formatMoney(1234.5);
    expect(rendered).toBe((1234.5).toLocaleString('es-ES'));
    expect(rendered).not.toMatch(/[$€£¥]/);
  });

  it("writes a date in the injected language, not the machine's", () => {
    const ts = Date.UTC(2026, 2, 12) / 1000;

    setRendererLocale('en-US');
    const english = formatValue(ts, 'date_abs');
    setRendererLocale('es-ES');
    const spanish = formatValue(ts, 'date_abs');

    expect(english).toMatch(/Mar/);
    expect(spanish).toMatch(/mar/);
    expect(english).not.toBe(spanish);
  });
});
