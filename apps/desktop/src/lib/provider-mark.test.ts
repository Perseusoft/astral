import { describe, expect, it } from 'vitest';
import { providerMark } from './provider-mark';
import { PROVIDER_LOGOS } from './provider-logos';

/**
 * The blue "D" in the bug report.
 *
 * The input bar showed a generic letter badge where the picker, two inches
 * away, showed the real DeepSeek mark — for the same model, from the same two
 * tables. The difference was one line: the input bar extracted the vendor with
 * `split('/')[0]`, so the OpenRouter alias `~deepseek/deepseek-flash-latest`
 * resolved to a vendor named `~deepseek` and missed the logo, while
 * `providerBadge` (which strips the tilde) resolved `deepseek` and drew a
 * letter.
 */
describe('providerMark', () => {
  it('finds the real mark for an OpenRouter alias id — the reported case', () => {
    const mark = providerMark('~deepseek/deepseek-flash-latest');
    expect(mark.vendor).toBe('deepseek');
    expect(mark.logo, 'the alias must resolve to the vendor that has artwork').toBeDefined();
    expect(mark.logo).toBe(PROVIDER_LOGOS.deepseek);
    // The brand colour comes from the logo, not from the letter table, so the
    // two surfaces cannot disagree about the circle either.
    expect(mark.color).toBe(PROVIDER_LOGOS.deepseek.color);
  });

  it('resolves the plain id to the same mark as its alias', () => {
    expect(providerMark('deepseek/deepseek-chat').logo).toBe(
      providerMark('~deepseek/deepseek-flash-latest').logo,
    );
  });

  it('keeps the letter badge for vendors with no artwork, and never a blank', () => {
    // OpenRouter's catalogue runs to hundreds of models across far more vendors
    // than anyone will draw. The fallback is load-bearing, not a leftover.
    const mark = providerMark('nousresearch/hermes-4-70b');
    expect(mark.logo).toBeUndefined();
    expect(mark.badge.letter).toBe('N');
    expect(mark.color).toBe(mark.badge.color);
    expect(mark.color).toMatch(/^(#|hsl)/);
  });

  it('answers for every id it can be handed, including Auto', () => {
    for (const id of ['', '   ', 'gpt-4o-mini', '~', 'weird//id']) {
      const mark = providerMark(id);
      expect(mark.badge.letter.length, `empty mark for ${JSON.stringify(id)}`).toBeGreaterThan(0);
      expect(mark.color, `no colour for ${JSON.stringify(id)}`).toBeTruthy();
    }
  });

  it('covers every vendor in the logo table, so an added logo is reachable', () => {
    // Guards the composition rather than the data: if `vendorOf` and the logo
    // table ever stop agreeing on a slug, the logo becomes unreachable and the
    // surface silently drops to a letter — which is this bug, again.
    for (const vendor of Object.keys(PROVIDER_LOGOS)) {
      expect(providerMark(`${vendor}/some-model`).logo, `${vendor} is unreachable`).toBeDefined();
      expect(providerMark(`~${vendor}/some-model-latest`).logo, `~${vendor} is unreachable`)
        .toBeDefined();
    }
  });
});
