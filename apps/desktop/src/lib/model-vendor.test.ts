import { describe, expect, it } from 'vitest';
import { isAliasModelId, vendorOf } from './model-vendor';
import { providerBadge } from './provider-icon';

describe('vendorOf', () => {
  it('reads the vendor off an ordinary OpenRouter id', () => {
    expect(vendorOf('deepseek/deepseek-chat')).toBe('deepseek');
    expect(vendorOf('meta-llama/llama-3.3-70b-instruct')).toBe('meta-llama');
    expect(vendorOf('anthropic/claude-sonnet-4.5')).toBe('anthropic');
  });

  /**
   * The picker put `~deepseek/deepseek-flash-latest` under a heading reading
   * `~DEEPSEEK`, right above a `DEEPSEEK` heading holding
   * `deepseek/deepseek-chat`. One company, two groups, and the alias group
   * looked like something Astral had invented — which is what made a perfectly
   * valid id feel untrustworthy at the moment the user picked it.
   */
  it('does not invent a vendor out of the alias marker', () => {
    expect(vendorOf('~deepseek/deepseek-flash-latest')).toBe('deepseek');
    expect(vendorOf('~anthropic/claude-sonnet-latest')).toBe('anthropic');
    expect(vendorOf('~google/gemini-flash-latest')).toBe('google');
    expect(vendorOf('~x-ai/grok-latest')).toBe('x-ai');
  });

  it('groups an alias with the vendor it is an alias for', () => {
    expect(vendorOf('~deepseek/deepseek-flash-latest')).toBe(
      vendorOf('deepseek/deepseek-chat'),
    );
  });

  it('survives an id with no vendor at all', () => {
    expect(vendorOf('gpt-4o-mini')).toBe('gpt-4o-mini');
    expect(vendorOf('')).toBe('');
  });
});

describe('isAliasModelId', () => {
  it('recognises the floating-alias namespace', () => {
    expect(isAliasModelId('~deepseek/deepseek-flash-latest')).toBe(true);
    expect(isAliasModelId('deepseek/deepseek-chat')).toBe(false);
  });
});

describe('providerBadge', () => {
  it('gives an alias the vendor brand, not a tilde in a circle', () => {
    expect(providerBadge('~deepseek/deepseek-flash-latest')).toEqual(
      providerBadge('deepseek/deepseek-chat'),
    );
    expect(providerBadge('~deepseek/deepseek-flash-latest').letter).toBe('D');
  });
});
